import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DossierSearchPage from '../DossierSearchPage'
import RouteView from '../../components/shell/RouteView'
import { SearchHost } from '../../components/search/SearchHost'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { useNavigation } from '../../navigation/navigation'
import { SEARCH_DEBOUNCE_MS } from '../../hooks/useSearch'
import {
  _resetSearchSessionForTests,
  getSearchEntry,
  searchEntryKey
} from '../../stores/searchSession'
import { _resetViewModeStoreForTests, setViewMode } from '../../viewMode/viewModeStore'
import {
  answer,
  deferred,
  doc,
  exactHit,
  literature,
  makeLiteratureResult
} from '../../components/search/__tests__/searchFixtures'
import { makeDossierWork, makeLiteratureText, makeWork } from '../../test/literatureFixtures'
import type { Dossier } from '../../../../shared/types/Dossier'
import type { LiteratureSearchResults, SearchQueryInput } from '../../../../shared/types/Search'
import type { SpeakerNames } from '../../../../shared/types/Speakers'

/**
 * #211 — Suche in einem Patientendossier: Bereich erkennbar (AK 2), Anfrage
 * nur in diesem Dossier (AK 1), keine Dossier-Treffer, nicht unter «Letzte
 * Suchen» (OOS 3), Anfrage und Treffer bleiben bis zur nächsten Suche oder
 * zum Löschen des Dossiers (AK 4).
 */

vi.mock('../ReviewEditor', () => ({
  default: ({ sessionId, onBack }: { sessionId: string; onBack: () => void }) => (
    <div>
      <p>Editor {sessionId}</p>
      <button onClick={onBack}>Editor verlassen</button>
    </div>
  )
}))

const DOSSIER: Dossier = {
  id: 'd1',
  firstName: 'Lukas',
  lastName: 'Hofer',
  publicId: 'K7QF-2M9X',
  birthDate: '1978-02-03',
  diagnoses: '',
  medication: '',
  note: '',
  createdAt: '2026-10-01T08:00:00.000Z',
  updatedAt: '2026-10-01T08:00:00.000Z'
}

function RouteProbe(): React.JSX.Element {
  const { route } = useNavigation()
  return <p data-testid="route">{JSON.stringify(route)}</p>
}

beforeEach(() => {
  _resetSearchSessionForTests()
  _resetViewModeStoreForTests()
  window.api = createMockApi({
    dossiers: { get: vi.fn().mockResolvedValue(DOSSIER) },
    search: {
      query: vi.fn().mockImplementation(async (input: SearchQueryInput) =>
        answer(input.requestId, {
          // Der Main-Prozess liefert bei einer Dossier-Suche keine Dossiers
          dossiers: [],
          results: [doc('s1', { hits: [exactHit()] })],
          semantic: 'model-missing'
        })
      )
    }
  })
})

afterEach(() => {
  // Erst abbauen: der geleerte Speicher rendert sonst die noch offene Seite
  cleanup()
  _resetSearchSessionForTests()
})

async function search(text: string): Promise<void> {
  const input = await screen.findByRole('combobox', {
    name: 'Suchanfrage im Patientendossier Hofer, Lukas'
  })
  fireEvent.change(input, { target: { value: text } })
  await screen.findByText('[PERSON 1] Sitzung s1')
}

describe('Suche im Patientendossier (#211)', () => {
  it('nennt den Bereich und sucht nur in diesem Dossier', async () => {
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    expect(await screen.findByText('Suche im Patientendossier')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Hofer, Lukas' })).toBeTruthy()
    await search('Brändli')
    expect(window.api.search.query).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'Brändli', scope: { kind: 'dossier', dossierId: 'd1' } })
    )
    expect(screen.getByText('1 Eintrag · Ausschnitte im Klartext')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Patientendossiers' })).toBeNull()
  })

  it('nimmt die Anfrage nicht unter «Letzte Suchen» auf — auch nicht beim Öffnen eines Treffers', async () => {
    renderWithProviders(
      <>
        <RouteProbe />
        <RouteView />
      </>,
      { route: { kind: 'dossierSearch', dossierId: 'd1' } }
    )
    await search('Brändli')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    const hit = screen.getAllByRole('option').find((o) => o.textContent?.includes('Brändli'))!
    await userEvent.click(hit)
    expect(JSON.parse(screen.getByTestId('route').textContent!)).toMatchObject({
      kind: 'session',
      sessionId: 's1',
      dossierId: 'd1',
      focus: { kind: 'hit' }
    })
    expect(window.api.search.recentRemember).not.toHaveBeenCalled()
  })

  it('öffnet auch das Dokument selbst aus der Sicht dieses Dossiers', async () => {
    renderWithProviders(
      <>
        <RouteProbe />
        <RouteView />
      </>,
      { route: { kind: 'dossierSearch', dossierId: 'd1' } }
    )
    await search('Brändli')
    await userEvent.click(screen.getAllByRole('option')[0])
    expect(JSON.parse(screen.getByTestId('route').textContent!)).toEqual({
      kind: 'session',
      sessionId: 's1',
      dossierId: 'd1'
    })
  })

  it('zeigt nach dem Schliessen der Sitzung dieselbe Anfrage und dieselben Treffer (AK 4)', async () => {
    renderWithProviders(
      <>
        <RouteProbe />
        <RouteView />
      </>,
      { route: { kind: 'dossierSearch', dossierId: 'd1' } }
    )
    await search('Brändli')
    await userEvent.click(screen.getAllByRole('option')[1])
    await userEvent.click(await screen.findByText('Editor verlassen'))
    expect(await screen.findByText('[PERSON 1] Sitzung s1')).toBeTruthy()
    expect(screen.getByRole('combobox')).toHaveValue('Brändli')
    expect(window.api.search.query).toHaveBeenCalledTimes(1)
  })

  it('verwirft Anfrage und Treffer, wenn das Dossier gelöscht wird', async () => {
    renderWithProviders(
      <>
        <SearchHost />
        <DossierSearchPage dossierId="d1" />
      </>,
      { route: { kind: 'dossierSearch', dossierId: 'd1' } }
    )
    await search('Brändli')
    const key = searchEntryKey({ kind: 'dossier', dossierId: 'd1' })
    expect(getSearchEntry(key).submitted).toBe('Brändli')
    act(() => emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: ['d1'] }))
    expect(getSearchEntry(key).submitted).toBeNull()
  })

  it('hält Anfrage und Treffer pro Dossier getrennt und bringt beim Zurückkehren die eigenen zurück', async () => {
    const SARA: Dossier = { ...DOSSIER, id: 'd2', firstName: 'Sara', lastName: 'Meier' }
    vi.mocked(window.api.dossiers.get).mockImplementation(async (id) =>
      id === 'd2' ? SARA : DOSSIER
    )
    // Ohne Suchmodell (passend zu semantic: 'model-missing' der Antworten) —
    // sonst holte die Seite beim Zurückkehren die Suche nach Bedeutung nach
    vi.mocked(window.api.search.open).mockResolvedValue({
      model: { status: 'unpublished' },
      semantic: 'model-missing'
    })
    // Jedes Dossier hat eigene Treffer — so ist sichtbar, wessen Ergebnis angezeigt wird
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, {
        dossiers: [],
        results: [
          doc(input.scope.kind === 'dossier' && input.scope.dossierId === 'd2' ? 's7' : 's1')
        ],
        semantic: 'model-missing'
      })
    )
    const searchIn = async (name: string, text: string, hit: string): Promise<void> => {
      const input = await screen.findByRole('combobox', {
        name: `Suchanfrage im Patientendossier ${name}`
      })
      fireEvent.change(input, { target: { value: text } })
      await screen.findByText(`[PERSON 1] Sitzung ${hit}`)
    }

    const first = renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    await searchIn('Hofer, Lukas', 'Brändli', 's1')
    first.unmount()

    // Anderes Dossier: leer, nichts von Hofer — und die Suche dort bleibt auf d2
    const second = renderWithProviders(<DossierSearchPage dossierId="d2" />, {
      route: { kind: 'dossierSearch', dossierId: 'd2' }
    })
    const input = await screen.findByRole('combobox', {
      name: 'Suchanfrage im Patientendossier Meier, Sara'
    })
    expect(input).toHaveValue('')
    expect(screen.queryByText('[PERSON 1] Sitzung s1')).toBeNull()
    await searchIn('Meier, Sara', 'Keller', 's7')
    expect(window.api.search.query).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'Keller', scope: { kind: 'dossier', dossierId: 'd2' } })
    )
    second.unmount()

    // Zurück zu Hofer: dessen Anfrage und Treffer, ohne neue Anfrage
    const calls = vi.mocked(window.api.search.query).mock.calls.length
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    expect(
      await screen.findByRole('combobox', { name: 'Suchanfrage im Patientendossier Hofer, Lukas' })
    ).toHaveValue('Brändli')
    expect(await screen.findByText('[PERSON 1] Sitzung s1')).toBeTruthy()
    expect(screen.queryByText('[PERSON 1] Sitzung s7')).toBeNull()
    expect(window.api.search.query).toHaveBeenCalledTimes(calls)
    expect(getSearchEntry(searchEntryKey({ kind: 'dossier', dossierId: 'd1' })).submitted).toBe(
      'Brändli'
    )
    expect(getSearchEntry(searchEntryKey({ kind: 'dossier', dossierId: 'd2' })).submitted).toBe(
      'Keller'
    )
  })

  it('zeigt die Reihenfolge der Antwort (#211 AK 3) und Klartext-Ausschnitte nur in «Klartext» auswählbar', async () => {
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, {
        results: [doc('s2'), doc('s1'), doc('s3')],
        semantic: 'model-missing'
      })
    )
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    await search('Brändli')
    const headers = screen
      .getAllByRole('option')
      .filter((o) => !o.textContent?.includes('Brändli'))
      .map((o) => o.textContent?.match(/Sitzung (s\d)/)?.[1])
    expect(headers).toEqual(['s2', 's1', 's3'])
    expect(screen.getByTestId('search-results')).toHaveClass('select-none')
    expect(screen.getByRole('note', { name: 'Ausschnitte im Klartext' })).toBeTruthy()
    act(() => setViewMode('plain'))
    expect(screen.getByTestId('search-results')).not.toHaveClass('select-none')
    expect(screen.queryByRole('note', { name: 'Ausschnitte im Klartext' })).toBeNull()
  })

  it('nach Pfeiltasten bleiben die Positionen, «nach Relevanz sortieren» stellt die Antwort her', async () => {
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, { results: [doc('s1'), doc('s2')], semantic: 'pending' })
    )
    vi.mocked(window.api.search.semantic).mockImplementation(async (input) =>
      answer(input.requestId, { results: [doc('s3'), doc('s2'), doc('s1')], semantic: 'complete' })
    )
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const semantic = vi.mocked(window.api.search.semantic).getMockImplementation()!
    vi.mocked(window.api.search.semantic).mockImplementation(async (input) => {
      await gate
      return semantic(input)
    })
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    await search('Brändli')
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    release()
    const sort = await screen.findByRole('button', { name: /nach Relevanz sortieren/ })
    const order = (): Array<string | undefined> =>
      screen
        .getAllByRole('option')
        .filter((o) => !o.textContent?.includes('Brändli'))
        .map((o) => o.textContent?.match(/Sitzung (s\d)/)?.[1])
    expect(order()).toEqual(['s1', 's2', 's3'])
    await userEvent.click(sort)
    expect(order()).toEqual(['s3', 's2', 's1'])
  })

  it('meldet keine Treffer mit dem Hinweis auf die Suche über alle Inhalte', async () => {
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, { semantic: 'complete' })
    )
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    const input = await screen.findByRole('combobox', {
      name: 'Suchanfrage im Patientendossier Hofer, Lukas'
    })
    fireEvent.change(input, { target: { value: 'Kündigung Mietwohnung' } })
    expect(
      await screen.findByText(/Im Patientendossier Hofer, Lukas passt keine Stelle/)
    ).toHaveTextContent('Für alle Inhalte suchen Sie mit ⌘K.')
    // Kopfzeile wie bei Treffern, mit der Anzahl 0
    expect(screen.getByText('0 Einträge · Ausschnitte im Klartext')).toBeTruthy()
  })

  it('zeigt vor der ersten Suche nur den Hinweis zu den Ausschnitten', async () => {
    renderWithProviders(<DossierSearchPage dossierId="d1" />, {
      route: { kind: 'dossierSearch', dossierId: 'd1' }
    })
    expect(await screen.findByText('Ausschnitte im Klartext')).toBeTruthy()
    expect(screen.queryByText(/(Eintrag|Einträge) ·/)).toBeNull()
  })
})

describe('Sprechernamen in den Treffern (#257)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function renderPage(): Promise<void> {
    await act(async () => {
      renderWithProviders(<DossierSearchPage dossierId="d1" />, {
        route: { kind: 'dossierSearch', dossierId: 'd1' }
      })
    })
  }

  async function searchFor(text: string): Promise<void> {
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } })
    await act(() => vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS))
  }

  async function emitChanged(event: 'sessions.onChanged' | 'dossiers.onChanged'): Promise<void> {
    await act(async () => emitApiEvent(window.api, event, { deletedIds: [] }))
  }

  it('zeigt die Namen aus der Sicht dieses Dossiers', async () => {
    vi.mocked(window.api.speakers.names).mockResolvedValue({ s1: { B: 'Klient:in 1' } })
    await renderPage()
    await searchFor('Brändli')
    expect(screen.getByText('Klient:in 1 · 00:14:32')).toBeTruthy()
    expect(window.api.speakers.names).toHaveBeenCalledWith(['s1'], 'd1')
  })

  it('fragt ohne Treffer nicht nach Namen', async () => {
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, { semantic: 'complete' })
    )
    await renderPage()
    await searchFor('Nichts')
    expect(screen.getAllByText('Keine Treffer für «Nichts»')).not.toHaveLength(0)
    await emitChanged('sessions.onChanged')
    expect(window.api.speakers.names).not.toHaveBeenCalled()
  })

  it('zeigt nach einer Zuordnung den neuen Namen am selben Treffer, ohne neu zu suchen', async () => {
    const names = vi.mocked(window.api.speakers.names)
    await renderPage()
    await searchFor('Brändli')
    expect(screen.getByText('Person B · 00:14:32')).toBeTruthy()
    names.mockResolvedValue({ s1: { B: 'Klient:in 1' } })
    await emitChanged('sessions.onChanged')
    expect(screen.getByText('Klient:in 1 · 00:14:32')).toBeTruthy()
    names.mockResolvedValue({ s1: { B: 'Partner:in 1' } })
    await emitChanged('dossiers.onChanged')
    expect(screen.getByText('Partner:in 1 · 00:14:32')).toBeTruthy()
    expect(window.api.search.query).toHaveBeenCalledTimes(1)
  })

  it('eine späte Antwort zu früheren Treffern verdrängt die Namen der neuen nicht', async () => {
    const first = deferred<Record<string, SpeakerNames>>()
    vi.mocked(window.api.speakers.names).mockImplementation((ids) =>
      ids.includes('s1') ? first.promise : Promise.resolve({ s2: { B: 'Klient:in 1' } })
    )
    await renderPage()
    await searchFor('Brändli')
    vi.mocked(window.api.search.query).mockImplementation(async (input) =>
      answer(input.requestId, { results: [doc('s2')], semantic: 'model-missing' })
    )
    await searchFor('Keller')
    expect(screen.getByText('Person B · 00:14:32')).toBeTruthy()
    await act(async () => first.resolve({ s1: { B: 'Therapeut:in 1' } }))
    expect(screen.getByText('Klient:in 1 · 00:14:32')).toBeTruthy()
  })
})

describe('Fachliteratur in der Suche im Patientendossier (#283)', () => {
  function setup(
    results: LiteratureSearchResults,
    linked: string[],
    entries = [doc('s1', { hits: [exactHit()] })]
  ): { listForDossier: ReturnType<typeof vi.fn> } {
    const listForDossier = vi
      .fn()
      .mockResolvedValue(linked.map((id) => makeDossierWork({ id, title: `Werk ${id}` })))
    window.api = createMockApi({
      dossiers: { get: vi.fn().mockResolvedValue(DOSSIER) },
      search: {
        query: vi
          .fn()
          .mockImplementation(async (input: SearchQueryInput) =>
            answer(input.requestId, { results: entries, literature: results })
          )
      },
      literature: {
        listForDossier,
        get: vi.fn().mockResolvedValue(makeWork()),
        text: vi.fn().mockResolvedValue(makeLiteratureText(['Die Exposition wirkt bei Angst.']))
      }
    })
    renderWithProviders(
      <>
        <RouteView />
        <RouteProbe />
      </>,
      { route: { kind: 'dossierSearch', dossierId: 'd1' } }
    )
    return { listForDossier }
  }

  async function type(): Promise<void> {
    fireEvent.change(
      await screen.findByRole('combobox', {
        name: 'Suchanfrage im Patientendossier Hofer, Lukas'
      }),
      { target: { value: 'angst' } }
    )
  }

  it('zeigt die Textstellen unter den Treffern und führt mit den Pfeiltasten hinein', async () => {
    const user = userEvent.setup()
    setup(literature([makeLiteratureResult('w1')], { total: 2, pending: 1 }), ['w1', 'w2'])
    await type()

    const heading = await screen.findByRole('heading', { name: 'Fachliteratur' })
    const lists = screen.getAllByRole('listbox')
    expect(lists).toHaveLength(2)
    expect(lists[1]).toHaveAttribute('aria-labelledby', heading.id)
    expect(screen.getByRole('note', { name: 'Unvollständige Treffer' })).toHaveTextContent(
      '1 Werk wird noch aufbereitet'
    )

    // Kopf und Fundstelle des Eintrags, dann Kopf und Textstelle des Werks
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}')

    expect(await screen.findByRole('region', { name: 'Text des Werks' })).toBeInTheDocument()
  })

  it('sagt, wenn in der verknüpften Fachliteratur nichts passt', async () => {
    setup(literature([], { total: 1 }), ['w1'], [])
    await type()

    expect(
      await screen.findByText('Keine Textstelle in der verknüpften Fachliteratur.')
    ).toBeInTheDocument()
    expect(screen.getByText(/passt keine Stelle zu dieser Anfrage/)).toBeInTheDocument()
  })

  it('sieht ohne verknüpfte Werke aus wie bisher', async () => {
    setup(literature([]), [])
    await type()

    await screen.findByText('[PERSON 1] Sitzung s1')
    expect(screen.queryByRole('heading', { name: 'Fachliteratur' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('listbox')).toHaveLength(1)
  })

  it('zeigt ein gelöstes Werk auch in gemerkten Treffern nicht mehr', async () => {
    const { listForDossier } = setup(
      literature([makeLiteratureResult('w1'), makeLiteratureResult('w2')]),
      ['w1', 'w2']
    )
    await type()
    await screen.findByText('Werk w2')

    listForDossier.mockResolvedValue([makeDossierWork({ id: 'w1' })])
    await act(async () => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: [] }))

    expect(screen.queryByText('Werk w2')).not.toBeInTheDocument()
    expect(screen.getByText('Werk w1')).toBeInTheDocument()
  })
})
