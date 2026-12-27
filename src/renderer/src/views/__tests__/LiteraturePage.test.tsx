import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LiteraturePage from '../LiteraturePage'
import Sidebar from '../../components/shell/Sidebar'
import { useNavigation } from '../../navigation/navigation'
import { setImportFailures } from '../../stores/literatureImport'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import type { MockApiOverrides } from '../../test/mockApi'
import { makeLinkedEntry, makeWork } from '../../test/literatureFixtures'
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
  fireEvent.drop(screen.getByTestId('literature-drop'), {
    dataTransfer: { files: names.map((name) => new File([''], name)) }
  })
}

afterEach(() => act(() => setImportFailures([])))

describe('LiteraturePage', () => {
  it('erklärt die leere Übersicht und bietet keine Suche an', async () => {
    setup()

    expect(await screen.findByText('Noch keine Fachliteratur')).toBeInTheDocument()
    expect(screen.getByText(/als PDF oder EPUB ab/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Werk hinzufügen' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Bibliothek durchsuchen' })).toBeNull()
  })

  it('zeigt die Werke in gelieferter Reihenfolge mit Autor und Jahr und öffnet eines', async () => {
    setup({}, [
      makeWork({ id: 'w2', title: 'Neu', author: 'Muster', year: 2020 }),
      makeWork({ id: 'w1', title: 'Alt', author: '', year: null })
    ])

    const list = await screen.findByRole('list', { name: 'Werke' })
    const cards = within(list).getAllByRole('article')
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'Fachliteratur: Neu',
      'Fachliteratur: Alt'
    ])
    expect(within(cards[0]).getByText('Muster · 2020')).toBeInTheDocument()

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

  it('zeigt höchstens drei Verknüpfungen, Dossiers zuerst, ohne Klarnamen in Titeln', async () => {
    setup({}, [
      makeWork({
        dossiers: [makeDossierRef({ id: 'd1' }), makeDossierRef({ id: 'd2' })],
        entries: [
          makeLinkedEntry({ id: 'e1', title: '[PERSON 1] Start', titlePlain: 'Klarname Start' }),
          makeLinkedEntry({ id: 'e2' })
        ]
      })
    ])

    const links = await screen.findByRole('group', { name: 'Verknüpfungen' })
    expect(within(links).getAllByRole('button')).toHaveLength(4)
    expect(document.body.innerHTML).not.toContain('Klarname')

    await userEvent.click(within(links).getByRole('button', { name: '1 weitere Verknüpfung' }))
    expect(route()).toEqual({ kind: 'literatureWork', workId: 'w1', tab: 'links' })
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
    await screen.findByRole('list', { name: 'Werke' })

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

    await user.click(await screen.findByRole('button', { name: '«Alt» entfernen' }))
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
