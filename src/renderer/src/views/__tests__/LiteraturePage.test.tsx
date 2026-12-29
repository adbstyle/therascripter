import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LiteraturePage from '../LiteraturePage'
import Sidebar from '../../components/shell/Sidebar'
import { useNavigation } from '../../navigation/navigation'
import { setImportFailures } from '../../stores/literatureImport'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import type { MockApiOverrides } from '../../test/mockApi'
import { makeLinkedEntry, makeWork } from '../../test/literatureFixtures'
import {
  _resetOverviewsForTests,
  literatureViewStore,
  requestReveal,
  revealStore,
  updateView
} from '../../stores/overviews'
import { _resetSearchSessionForTests, getSearchEntry } from '../../stores/searchSession'
import { _resetDossierNamesForTests } from '../../stores/dossierNames'
import { makeDossierRef } from '../../test/dossierFixtures'
import { renderWithProviders } from '../../test/renderWithProviders'
import * as format from '../../utils/literatureFormat'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

vi.mock('../../utils/literatureFormat', async (load) => {
  const actual = await load<typeof import('../../utils/literatureFormat')>()
  return { ...actual, workStatus: vi.fn(actual.workStatus) }
})

function Probe(): React.JSX.Element {
  const { route, navigate } = useNavigation()
  return (
    <>
      <output data-testid="route">{JSON.stringify(route)}</output>
      <button onClick={() => navigate({ kind: 'dossiers' })}>weg</button>
    </>
  )
}

function setup(literature: MockApiOverrides['literature'] = {}, works: LiteratureListItem[] = []) {
  window.api = createMockApi({
    literature: { list: vi.fn().mockResolvedValue(works), ...literature }
  })
  return renderWithProviders(
    <>
      <LiteraturePage />
      <Probe />
    </>,
    { route: { kind: 'literature' } }
  )
}

const route = (): unknown => JSON.parse(screen.getByTestId('route').textContent ?? '')

const addButton = (): HTMLElement => screen.getAllByRole('button', { name: 'Werk hinzufügen' })[0]

function drop(names: string[]): void {
  vi.mocked(window.api.import.getPathForFile).mockImplementation((file) => `/x/${file.name}`)
  fireEvent.drop(screen.getByRole('heading', { level: 1 }), {
    dataTransfer: { files: names.map((name) => new File([''], name)) }
  })
}

beforeEach(() => {
  _resetOverviewsForTests()
  _resetSearchSessionForTests()
  _resetDossierNamesForTests()
})

afterEach(() => act(() => setImportFailures([])))

const titles = (): string[] =>
  screen.queryAllByRole('article').map((el) => el.querySelector('p')!.textContent!)
const field = (): HTMLElement =>
  screen.getByRole('textbox', { name: 'Titel oder Autor:in filtern' })

async function menu(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  action: string
): Promise<void> {
  await user.click(screen.getByRole('button', { name: `Aktionen für «${title}»` }))
  await user.click(screen.getByRole('menuitem', { name: action }))
}

async function filterBy(
  user: ReturnType<typeof userEvent.setup>,
  group: RegExp,
  option: string
): Promise<void> {
  if (!screen.queryByRole('menu', { name: 'Filtern und sortieren' })) {
    await user.click(screen.getByRole('button', { name: 'Filtern und sortieren' }))
  }
  await user.click(screen.getByRole('menuitem', { name: group }))
  await user.click(within(screen.getAllByRole('menu').at(-1)!).getByText(option))
}

describe('LiteraturePage', () => {
  it('erklärt die leere Übersicht und bietet keine Suche an', async () => {
    setup()

    expect(await screen.findByText('Noch keine Fachliteratur')).toBeInTheDocument()
    expect(screen.getByText(/als PDF oder EPUB ab/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Werk hinzufügen' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Bibliothek durchsuchen' })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('nennt Titel, Autor:in, Jahr, Format und Ablage und öffnet ein Werk (AK 11)', async () => {
    setup({}, [
      makeWork({ id: 'w2', title: 'Neu', author: 'Muster', year: 2020 }),
      makeWork({ id: 'w1', title: 'Alt', author: '', year: null, format: 'epub' })
    ])

    const cards = await screen.findAllByRole('article')
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'Fachliteratur: Neu',
      'Fachliteratur: Alt'
    ])
    expect(cards[0]).toHaveTextContent('Muster, 2020 · PDF · Nicht verknüpft')
    expect(cards[1]).toHaveTextContent('Ohne Autor:in und Jahr · EPUB')
    expect(cards[0].querySelector('time')).toHaveAttribute('datetime', '2026-11-01T10:00:00.000Z')

    await userEvent.click(screen.getByRole('button', { name: 'Alt öffnen' }))
    expect(route()).toEqual({ kind: 'literatureWork', workId: 'w1' })
  })

  it('zeigt Verarbeitung, Lesbarkeit und Fehlschlag und versucht erneut', async () => {
    setup({}, [
      makeWork({ id: 'a', processing: { state: 'running', phase: 'text', done: 3, total: 12 } }),
      makeWork({ id: 'b', readability: 'partial', textlessCount: 2 }),
      makeWork({ id: 'c', processing: { state: 'failed', reason: 'file-missing' } })
    ])

    expect(await screen.findByText('Text wird übernommen – 3 von 12 Seiten')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')
    expect(screen.getByText('Teilweise lesbar · 2 von 12 Seiten ohne Text')).toBeInTheDocument()
    expect(screen.getByText(/Verarbeitung gescheitert/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(window.api.literature.retry).toHaveBeenCalledWith('c')
  })

  it('rendert bei einem Fortschritt nur das betroffene Werk neu', async () => {
    const running = { state: 'running', phase: 'text', done: 1, total: 12 } as const
    setup({}, [
      makeWork({ id: 'w1', processing: running }),
      makeWork({ id: 'w2', processing: running })
    ])
    await screen.findAllByRole('article')
    vi.mocked(format.workStatus).mockClear()

    act(() =>
      emitApiEvent(window.api, 'literature.onProgress', {
        workId: 'w2',
        phase: 'text',
        done: 6,
        total: 12
      })
    )

    expect(screen.getByText('Text wird übernommen – 6 von 12 Seiten')).toBeInTheDocument()
    expect(vi.mocked(format.workStatus).mock.calls.map(([item]) => item.id)).toEqual(['w2'])
  })

  it('nennt Verknüpfungen als Anzahl, Dossiers vor Einträgen, ohne Klartext', async () => {
    const entry = makeLinkedEntry({ title: '[PERSON 1] Start', titlePlain: 'Klarname Start' })
    setup({}, [
      makeWork({ id: 'a', title: 'A', entries: [entry], dossierIds: ['d1', 'd2'] }),
      makeWork({ id: 'b', title: 'B', entries: [entry] }),
      makeWork({ id: 'c', title: 'C', dossierIds: ['d1'], dossiers: [makeDossierRef()] })
    ])

    const [a, b, c] = await screen.findAllByRole('article')
    expect(a).toHaveTextContent('in 2 Dossiers')
    expect(b).toHaveTextContent('in 1 Eintrag')
    expect(c).toHaveTextContent('in 1 Dossier')
    expect(document.body.innerHTML).not.toContain('Klarname')
  })

  const library = [
    makeWork({
      id: 'w1',
      title: 'Schlaf',
      author: 'Zuber',
      createdAt: '2026-11-03T10:00:00.000Z',
      dossierIds: ['d1'],
      dossiers: [makeDossierRef()]
    }),
    makeWork({
      id: 'w2',
      title: 'Ängste',
      author: '',
      createdAt: '2026-11-02T10:00:00.000Z',
      readability: 'partial',
      textlessCount: 2
    }),
    makeWork({
      id: 'w3',
      title: 'Trauer',
      author: 'Amrein',
      createdAt: '2026-11-01T10:00:00.000Z',
      processing: { state: 'failed', reason: 'damaged' }
    })
  ]

  async function renderLibrary(): Promise<ReturnType<typeof userEvent.setup>> {
    const user = userEvent.setup()
    window.api = createMockApi({
      literature: { list: vi.fn().mockResolvedValue(library) },
      dossiers: {
        list: vi
          .fn()
          .mockResolvedValue([{ ...makeDossierRef(), entryCount: 0, lastEntryDay: null }])
      }
    })
    renderWithProviders(
      <>
        <LiteraturePage />
        <Probe />
      </>,
      { route: { kind: 'literature' } }
    )
    await screen.findAllByRole('article')
    return user
  }

  it('findet über Titel und Autor:in und nennt die Anzahl (AK 1/7)', async () => {
    const user = await renderLibrary()
    await user.type(field(), 'aeng')
    await waitFor(() => expect(titles()).toEqual(['Ängste']))
    expect(screen.getByText('1 von 3 Werken')).toBeInTheDocument()
    await user.clear(field())
    await user.type(field(), 'amr trau')
    await waitFor(() => expect(titles()).toEqual(['Trauer']))
  })

  it('grenzt auf Verknüpfung, Dossier und Stand ein (AK 2 bis 5)', async () => {
    const user = await renderLibrary()
    await user.click(screen.getByRole('button', { name: 'Verknüpft' }))
    expect(titles()).toEqual(['Schlaf'])
    await user.click(screen.getByRole('button', { name: 'Nicht verknüpft' }))
    expect(titles()).toEqual(['Ängste', 'Trauer'])
    await user.click(screen.getByRole('button', { name: 'Alle' }))
    await filterBy(user, /Patientendossier/, 'Ohne Dossier')
    expect(titles()).toEqual(['Ängste', 'Trauer'])
    await filterBy(user, /Patientendossier/, 'Hofer, Lukas')
    expect(titles()).toHaveLength(3)
    await filterBy(user, /Stand/, 'Fehler')
    await filterBy(user, /Stand/, 'Eingeschränkt lesbar')
    expect(titles()).toEqual(['Ängste', 'Trauer'])
    expect(screen.getByRole('button', { name: 'Filtern und sortieren' })).toHaveTextContent(
      '2 Filter'
    )
  })

  it('hebt die Filter auf und behält Suchbegriff und Auswahl (AK 8)', async () => {
    const user = await renderLibrary()
    await user.click(screen.getByRole('button', { name: 'Nicht verknüpft' }))
    await user.type(field(), 'trauer')
    await filterBy(user, /Stand/, 'Fertig')
    expect(await screen.findByText('Kein Werk passt zu «trauer».')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Alle Filter löschen' }))
    expect(titles()).toEqual(['Trauer'])
    expect(literatureViewStore.get()).toMatchObject({ query: 'trauer', tab: 'unlinked' })
    await user.clear(field())
    await filterBy(user, /Stand/, 'Wartet')
    expect(screen.getByText('Zu diesen Filtern passt nichts.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Suche und Filter zurücksetzen' }))
    expect(titles()).toHaveLength(3)
  })

  it('sortiert nach Ablage, Titel und Autor:in, ohne Autor:in zuletzt (AK 6, PC 2)', async () => {
    const user = await renderLibrary()
    expect(titles()).toEqual(['Schlaf', 'Ängste', 'Trauer'])
    await filterBy(user, /Sortieren/, 'Titel')
    expect(titles()).toEqual(['Ängste', 'Schlaf', 'Trauer'])
    await filterBy(user, /Sortieren/, 'Autor:in')
    expect(titles()).toEqual(['Trauer', 'Schlaf', 'Ängste'])
  })

  it('führt den Begriff nur im Speicher in die Suche der Bibliothek (AK 9)', async () => {
    const user = await renderLibrary()
    await user.type(field(), 'schlaf')
    await user.click(
      await screen.findByRole('button', { name: '«schlaf» in den Texten der Bibliothek suchen' })
    )
    expect(route()).toEqual({ kind: 'literatureSearch' })
    expect(getSearchEntry('library').query).toBe('schlaf')
  })

  it('verknüpft aus der Zeile und hält das Werk, solange die Auswahl offen ist', async () => {
    const user = await renderLibrary()
    await user.click(screen.getByRole('button', { name: 'Nicht verknüpft' }))
    await menu(user, 'Trauer', 'Verknüpfen')
    const popover = await screen.findByRole('dialog', { name: '«Trauer» verknüpfen' })
    vi.mocked(window.api.literature.list).mockResolvedValue([
      library[0],
      library[1],
      { ...library[2], dossiers: [makeDossierRef()], dossierIds: ['d1'] }
    ])
    await user.click(await within(popover).findByRole('checkbox', { name: /Hofer, Lukas/ }))
    expect(window.api.literature.link).toHaveBeenCalledWith('w3', { kind: 'dossier', id: 'd1' })
    act(() => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(titles()).toContain('Trauer'))
    await user.click(within(popover).getByRole('button', { name: 'Fertig' }))
    await waitFor(() => expect(titles()).toEqual(['Ängste']))
  })

  it('hebt die ganze Eingrenzung auf, wenn sie ein abgelegtes Werk verbirgt (PC 3)', async () => {
    updateView(literatureViewStore, { query: 'schlaf', tab: 'linked', sort: 'title' })
    requestReveal('literature', 'w3')
    await renderLibrary()
    await waitFor(() => expect(titles()).toHaveLength(3))
    expect(literatureViewStore.get()).toMatchObject({ query: '', tab: 'all', sort: 'title' })
    expect(revealStore.get().literature).toBeNull()
  })

  it('merkt alle hinzugefügten Werke zum Anzeigen vor', async () => {
    const importWorks = vi.fn().mockResolvedValue({
      imported: [
        { id: 'n1', title: 'A' },
        { id: 'n2', title: 'B' }
      ],
      failed: []
    })
    setup({ import: importWorks }, [makeWork()])
    await screen.findByRole('article')
    drop(['a.pdf', 'b.pdf'])
    await waitFor(() => expect(revealStore.get().literature).toEqual(['n1', 'n2']))
  })

  it('nimmt abgelegte Dateien jeder Art an und nennt den Grund pro Datei', async () => {
    const importWorks = vi.fn().mockResolvedValue({
      imported: [{ id: 'w1', title: 'Neu' }],
      failed: [
        { fileName: 'a.docx', reason: 'Dieses Dateiformat wird nicht unterstützt.' },
        { fileName: 'b.pdf', reason: 'Die Datei ist leer.' }
      ]
    })
    setup({ import: importWorks }, [makeWork()])
    await screen.findByRole('article')

    drop(['neu.pdf', 'a.docx', 'b.pdf'])

    const box = await screen.findByRole('alert')
    expect(importWorks).toHaveBeenCalledWith(['/x/neu.pdf', '/x/a.docx', '/x/b.pdf'])
    expect(within(box).getByText('2 Dateien wurden nicht hinzugefügt')).toBeInTheDocument()
    expect(
      within(box)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual([
      'a.docx — Dieses Dateiformat wird nicht unterstützt.',
      'b.pdf — Die Datei ist leer.'
    ])

    await userEvent.click(within(box).getByRole('button', { name: 'Hinweis schliessen' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('teilt mehr als 100 Dateien auf mehrere Aufrufe auf', async () => {
    const importWorks = vi.fn().mockResolvedValue({ imported: [], failed: [] })
    const paths = Array.from({ length: 230 }, (_, i) => `/x/${i}.pdf`)
    setup({ import: importWorks, showImportDialog: vi.fn().mockResolvedValue(paths) })
    await screen.findByText('Noch keine Fachliteratur')

    await userEvent.click(addButton())

    await waitFor(() => expect(importWorks).toHaveBeenCalledTimes(3))
    expect(importWorks.mock.calls.map(([part]) => part.length)).toEqual([100, 100, 30])
  })

  it('zeigt den laufenden Import und meldet ihn, wenn der USER weitergegangen ist', async () => {
    let finish: (value: unknown) => void = () => {}
    setup({
      showImportDialog: vi.fn().mockResolvedValue(['/x/a.pdf', '/x/b.pdf']),
      import: vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)))
    })
    await screen.findByText('Noch keine Fachliteratur')

    await userEvent.click(addButton())
    const [busy] = await screen.findAllByRole('button', { name: 'Wird hinzugefügt …' })
    expect(busy).toHaveAttribute('aria-busy', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'weg' }))
    await act(async () =>
      finish({
        imported: [{ id: 'w1', title: 'A' }],
        failed: [{ fileName: 'b.pdf', reason: 'Die Datei ist leer.' }]
      })
    )

    expect(route()).toEqual({ kind: 'dossiers' })
    expect(screen.getByText('1 Werk hinzugefügt.')).toBeInTheDocument()
    expect(
      screen.getByText('1 Datei wurde nicht hinzugefügt. Der Grund steht unter «Fachliteratur».')
    ).toBeInTheDocument()
  })

  it('fügt über die Seitenleiste hinzu und führt zur Übersicht', async () => {
    window.api = createMockApi({
      literature: {
        showImportDialog: vi.fn().mockResolvedValue(['/x/a.pdf']),
        import: vi.fn().mockResolvedValue({ imported: [{ id: 'w1', title: 'A' }], failed: [] })
      }
    })
    renderWithProviders(
      <>
        <Sidebar />
        <Probe />
      </>
    )

    await userEvent.click(screen.getByRole('button', { name: 'Werk hinzufügen' }))

    await waitFor(() => expect(route()).toEqual({ kind: 'literature' }))
  })

  it('entfernt ein Werk von seiner Karte, erst nach Bestätigung', async () => {
    const user = userEvent.setup()
    setup({}, [makeWork({ id: 'w1', title: 'Alt' })])

    await screen.findByRole('article')
    await menu(user, 'Alt', 'Entfernen')
    await user.click(
      within(screen.getByRole('dialog', { name: 'Werk entfernen?' })).getByRole('button', {
        name: 'Entfernen'
      })
    )

    expect(window.api.literature.delete).toHaveBeenCalledWith('w1')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('nimmt während eines Imports abgelegte Dateien danach mit', async () => {
    let finish = (): void => {}
    const importFiles = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ imported: [], failed: [] })
          })
      )
      .mockResolvedValue({ imported: [], failed: [{ fileName: 'b.txt', reason: 'Kein PDF' }] })
    setup({ import: importFiles })
    await screen.findByText('Noch keine Fachliteratur')

    drop(['a.pdf'])
    await waitFor(() => expect(importFiles).toHaveBeenCalledTimes(1))
    drop(['b.txt'])
    expect(importFiles).toHaveBeenCalledTimes(1)
    await act(async () => finish())

    await waitFor(() => expect(importFiles).toHaveBeenLastCalledWith(['/x/b.txt']))
    expect(await screen.findByText('b.txt')).toBeInTheDocument()
  })
})
