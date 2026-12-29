import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionsPage from '../SessionsPage'
import { useNavigation } from '../../navigation/navigation'
import { createMockApi, emitApiEvent, makeSession } from '../../test/mockApi'
import { makeNote, makeNoteListItem } from '../../test/noteFixtures'
import { makeDossierRef } from '../../test/dossierFixtures'
import { renderWithProviders } from '../../test/renderWithProviders'
import {
  _resetOverviewsForTests,
  entriesViewStore,
  requestReveal,
  revealStore,
  updateView
} from '../../stores/overviews'
import { _resetSearchSessionForTests, searchModalOpen } from '../../stores/searchSession'
import { _resetDossierNamesForTests } from '../../stores/dossierNames'
import { _resetViewModeStoreForTests, setViewMode } from '../../viewMode/viewModeStore'
import { createValueStore } from '../../utils/valueStore'

const recording = {
  isRecording: false,
  sessionId: null as string | null,
  level: createValueStore(0),
  duration: createValueStore(0),
  error: null as string | null,
  startRecording: vi.fn(),
  stopRecording: vi.fn()
}
vi.mock('../../hooks/useRecording', () => ({ useRecording: () => recording }))

beforeEach(() => {
  recording.isRecording = false
  recording.sessionId = null
  _resetOverviewsForTests()
  _resetSearchSessionForTests()
  _resetDossierNamesForTests()
  _resetViewModeStoreForTests()
})

const daysAgo = (days: number): string => {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(12, 0, 0, 0)
  return date.toISOString()
}

const hofer = makeDossierRef({ id: 'h', firstName: 'Lukas', lastName: 'Hofer' })

const talk = makeSession({
  id: 'talk',
  title: 'Zweitgespräch',
  wordCount: 120,
  anonymizationCount: 3,
  literature: [{ id: 'w1', title: 'Werk' }] as never,
  dossiers: [hofer]
})
const report = makeSession({
  id: 'report',
  title: 'Arztbericht',
  type: 'pdf',
  status: 'error',
  errorMessage: 'Datei beschädigt',
  createdAt: daysAgo(10)
})
const note = makeNoteListItem({
  id: 'note',
  heading: 'Müde seit Mai',
  headingPseudo: 'Müde seit Mai',
  createdAt: daysAgo(45)
})

const list = vi.fn()
function setup(sessions = [talk, report], notes = [note]): void {
  list.mockReset().mockResolvedValue(sessions)
  window.api = createMockApi({
    sessions: { list },
    notes: { list: vi.fn().mockResolvedValue(notes) },
    dossiers: {
      list: vi.fn().mockResolvedValue([{ ...hofer, entryCount: 1, lastEntryDay: null }])
    }
  })
}

async function renderPage(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  renderWithProviders(<SessionsPage />)
  await screen.findAllByRole('article')
  return user
}

const titles = (): string[] =>
  screen.queryAllByRole('article').map((el) => el.querySelector('p')!.textContent!)
const tab = (name: string): HTMLElement =>
  within(screen.getByRole('group', { name: 'Art' })).getByRole('button', { name })
const row = (title: string): HTMLElement => screen.getByRole('article', { name: new RegExp(title) })
const field = (): HTMLElement => screen.getByRole('textbox', { name: 'Einträge filtern' })
const groups = (): string[] =>
  screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent!)

async function filterBy(
  user: ReturnType<typeof userEvent.setup>,
  group: RegExp,
  option: string
): Promise<void> {
  if (!screen.queryByRole('menu', { name: 'Filtern und sortieren' })) {
    await user.click(screen.getByRole('button', { name: 'Filtern und sortieren' }))
  }
  await user.click(screen.getByRole('menuitem', { name: group }))
  const sub = screen.getAllByRole('menu').at(-1)!
  await user.click(within(sub).getByText(option))
}

async function menuOf(user: ReturnType<typeof userEvent.setup>, title: string): Promise<string[]> {
  await user.click(screen.getByRole('button', { name: `Aktionen für «${title}»` }))
  return within(screen.getByRole('menu', { name: `Aktionen für «${title}»` }))
    .getAllByRole('menuitem')
    .map((item) => item.textContent!)
}

describe('Einträge durchsuchen und eingrenzen', () => {
  beforeEach(() => setup())

  it('findet über Titel und Dossiernamen, auch die erste Zeile einer Notiz (AK 1/2)', async () => {
    const user = await renderPage()
    await user.type(field(), 'HOFER zweit')
    await waitFor(() => expect(titles()).toEqual(['Zweitgespräch']))
    await user.clear(field())
    await user.type(field(), 'muede')
    await waitFor(() => expect(titles()).toEqual(['Müde seit Mai']))
  })

  it('grenzt auf eine Art ein (AK 3)', async () => {
    const user = await renderPage()
    await user.click(tab('Dokumente'))
    expect(titles()).toEqual(['Arztbericht'])
    await user.click(tab('Notizen'))
    expect(titles()).toEqual(['Müde seit Mai'])
    await user.click(tab('Alle'))
    expect(titles()).toHaveLength(3)
  })

  it('grenzt auf Dossiers und «Ohne Dossier» ein (AK 4)', async () => {
    const user = await renderPage()
    await filterBy(user, /Patientendossier/, 'Hofer, Lukas')
    expect(titles()).toEqual(['Zweitgespräch'])
    await filterBy(user, /Patientendossier/, 'Ohne Dossier')
    expect(titles()).toHaveLength(3)
    await filterBy(user, /Patientendossier/, 'Hofer, Lukas')
    expect(titles()).toEqual(['Arztbericht', 'Müde seit Mai'])
  })

  it('grenzt auf Zeitraum und Stand ein, nennt Filter und Anzahl (AK 5/6/9)', async () => {
    const user = await renderPage()
    expect(screen.queryByText(/von 3 Einträgen/)).toBeNull()
    await filterBy(user, /Zeitraum/, 'Letzte 30 Tage')
    expect(titles()).toEqual(['Zweitgespräch', 'Arztbericht'])
    expect(screen.getByText('2 von 3 Einträgen')).toBeInTheDocument()
    await filterBy(user, /Stand/, 'Fehler')
    expect(titles()).toEqual(['Arztbericht'])
    expect(screen.getByRole('button', { name: 'Filtern und sortieren' })).toHaveTextContent(
      '2 Filter'
    )
  })

  it('hebt alle Filter auf und behält Suchbegriff und Art (AK 10)', async () => {
    const user = await renderPage()
    await user.click(tab('Aufnahmen'))
    await user.type(field(), 'gespräch')
    await filterBy(user, /Stand/, 'Fehler')
    await user.click(screen.getByRole('button', { name: 'Alle Filter löschen' }))
    expect(titles()).toEqual(['Zweitgespräch'])
    expect(field()).toHaveValue('gespräch')
    expect(tab('Aufnahmen')).toHaveAttribute('aria-pressed', 'true')
  })

  it('sucht den Begriff in allen Texten weiter (AK 11)', async () => {
    const user = await renderPage()
    await user.type(field(), 'schlaf')
    await user.click(await screen.findByRole('button', { name: /«schlaf» in allen Texten suchen/ }))
    expect(searchModalOpen.get()).toBe(true)
  })

  it('sortiert in beiden Richtungen und nach Titel (AK 8, PC 2/4)', async () => {
    const user = await renderPage()
    expect(titles()).toEqual(['Zweitgespräch', 'Arztbericht', 'Müde seit Mai'])
    expect(groups()[0]).toBe('Heute')
    expect(groups().at(-1)).toBe('Älter')
    await filterBy(user, /Sortieren/, 'Älteste zuerst')
    expect(titles()).toEqual(['Müde seit Mai', 'Arztbericht', 'Zweitgespräch'])
    expect(groups().at(-1)).toBe('Heute')
    await filterBy(user, /Sortieren/, 'Titel')
    expect(titles()).toEqual(['Arztbericht', 'Müde seit Mai', 'Zweitgespräch'])
    expect(groups()).toEqual([])
  })

  it('nennt zu fertigen Einträgen Art, Zeit, Dossiers und Zahlen (AK 13)', async () => {
    await renderPage()
    const entry = row('Zweitgespräch')
    expect(within(entry).getByRole('img', { name: 'Sprachaufnahme' })).toBeInTheDocument()
    expect(entry).toHaveTextContent('Hofer, Lukas · 120 Wörter · 3 Pseudonymisierungen · 1 Werk')
    expect(entry.querySelector('time')).toHaveAttribute('datetime', talk.createdAt)
    expect(row('Arztbericht')).toHaveTextContent('(Importdatum)')
  })

  it('nennt den Fehlergrund und verarbeitet erneut (AK 14/15)', async () => {
    const user = await renderPage()
    const entry = row('Arztbericht')
    expect(entry).toHaveTextContent('Datei beschädigt')
    expect(within(entry).queryByRole('button', { name: 'Arztbericht öffnen' })).toBeNull()
    await user.click(within(entry).getByRole('button', { name: 'Erneut versuchen' }))
    expect(window.api.tasks.retry).toHaveBeenCalledWith('report')
  })

  it('bietet je Art und Stand die passenden Aktionen (AK 15)', async () => {
    setup([talk, report, makeSession({ id: 'rec', title: 'Offen', status: 'recording' })])
    const user = await renderPage()
    expect(await menuOf(user, 'Zweitgespräch')).toEqual(['Dossier zuordnen', 'Löschen'])
    await user.keyboard('{Escape}')
    expect(await menuOf(user, 'Arztbericht')).toEqual([
      'Dossier zuordnen',
      'Dokumentdatum ändern',
      'Löschen'
    ])
    await user.keyboard('{Escape}')
    expect(await menuOf(user, 'Offen')).toEqual(['Dossier zuordnen'])
  })

  it('löscht über das Menü', async () => {
    const user = await renderPage()
    await menuOf(user, 'Zweitgespräch')
    await user.click(screen.getByRole('menuitem', { name: 'Löschen' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /löschen/i }))
    expect(window.api.sessions.delete).toHaveBeenCalledWith('talk')
  })

  it('hält einen Eintrag mit offener Aktion, auch wenn er nicht mehr passt (AK 7)', async () => {
    const user = await renderPage()
    await filterBy(user, /Stand/, 'Fehler')
    await user.keyboard('{Escape}{Escape}')
    await menuOf(user, 'Arztbericht')
    await user.click(screen.getByRole('menuitem', { name: 'Dossier zuordnen' }))
    await screen.findByRole('checkbox')

    list.mockResolvedValue([talk, { ...report, status: 'queued' }])
    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(row('Arztbericht')).toHaveTextContent('Wartet'))

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull())
  })

  it('sagt, dass nichts passt, und hebt die Eingrenzung auf (PC 5)', async () => {
    const user = await renderPage()
    await user.type(field(), 'nirgends')
    expect(await screen.findByText('Kein Eintrag passt zu «nirgends».')).toBeInTheDocument()
    expect(screen.getByText('0 von 3 Einträgen')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Neu erfassen' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Suche und Filter zurücksetzen' }))
    expect(titles()).toHaveLength(3)
    expect(field()).toHaveValue('')
  })

  it('behält Eingrenzung und Sortierung beim Verlassen und bei ‹ (PC 1)', async () => {
    const user = userEvent.setup()
    function Pages(): React.JSX.Element {
      const { route, back } = useNavigation()
      return route.kind === 'sessions' ? (
        <SessionsPage />
      ) : (
        <button type="button" onClick={() => back()}>
          zurück
        </button>
      )
    }
    renderWithProviders(<Pages />)
    await screen.findAllByRole('article')
    await user.click(tab('Aufnahmen'))
    await user.type(field(), 'zweit')
    await filterBy(user, /Sortieren/, 'Titel')
    await user.click(screen.getByRole('button', { name: 'Zweitgespräch öffnen' }))
    await user.click(screen.getByRole('button', { name: 'zurück' }))
    await screen.findAllByRole('article')
    expect(field()).toHaveValue('zweit')
    expect(entriesViewStore.get()).toMatchObject({ kind: 'audio', sort: 'title' })
    expect(revealStore.get().entries).toBeNull()
  })

  it('hebt die ganze Eingrenzung auf, wenn sie einen anzuzeigenden Eintrag verbirgt (PC 3)', async () => {
    updateView(entriesViewStore, { query: 'zweit', kind: 'audio', sort: 'title' })
    requestReveal('entries', 'report')
    await renderPage()
    await waitFor(() => expect(titles()).toHaveLength(3))
    expect(entriesViewStore.get()).toMatchObject({ query: '', kind: 'all', sort: 'title' })
    expect(revealStore.get().entries).toBeNull()
  })

  it('behält die Eingrenzung, wenn der anzuzeigende Eintrag sichtbar ist (PC 3)', async () => {
    updateView(entriesViewStore, { kind: 'audio' })
    requestReveal('entries', 'talk')
    await renderPage()
    expect(entriesViewStore.get().kind).toBe('audio')
    expect(revealStore.get().entries).toBeNull()
  })

  it('zeigt die laufende Aufnahme trotz Eingrenzung, ohne «Aufnahme starten» (AK 7)', async () => {
    recording.isRecording = true
    recording.sessionId = 'rec'
    setup([talk, makeSession({ id: 'rec', title: 'Jetzt', status: 'recording' })])
    updateView(entriesViewStore, { kind: 'note' })
    const user = userEvent.setup()
    renderWithProviders(<SessionsPage />)
    expect(await screen.findByRole('button', { name: 'Aufnahme stoppen' })).toBeInTheDocument()
    expect(screen.getByText('Jetzt')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Neu erfassen' }))
    expect(screen.queryByRole('menuitem', { name: 'Aufnahme starten' })).toBeNull()
  })

  it('zeigt pseudonymisiert nirgends Klartext und findet ihn nicht', async () => {
    setup(
      [makeSession({ id: 'p', title: 'Gespräch [PERSON 1]', titlePlain: 'Gespräch Ruth Gerber' })],
      [
        makeNoteListItem({
          heading: 'Ruth ruft an',
          headingPseudo: '[PERSON 1] ruft an',
          excerpt: 'Ruth',
          excerptPseudo: '[PERSON 1]'
        })
      ]
    )
    const user = await renderPage()
    await menuOf(user, 'Gespräch [PERSON 1]')
    expect(document.body.innerHTML).not.toContain('Ruth')
    await user.click(screen.getByRole('menuitem', { name: 'Löschen' }))
    expect(document.body.innerHTML).not.toContain('Ruth')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' }))
    await user.type(field(), 'ruth')
    expect(await screen.findByText('Kein Eintrag passt zu «ruth».')).toBeInTheDocument()

    act(() => setViewMode('plain'))
    await waitFor(() => expect(titles()).toHaveLength(2))
  })

  it.each([
    ['PDF importieren', 'pdf-neu'],
    ['Neue Notiz', 'note-neu']
  ])('merkt das gerade Erfasste zum Anzeigen vor: %s (PC 3)', async (action, id) => {
    window.api.import.showPDFDialog = vi.fn().mockResolvedValue(['/tmp/a.pdf'])
    window.api.import.pdf = vi
      .fn()
      .mockResolvedValue({ sessions: [makeSession({ id })], unassigned: [], failed: [] })
    window.api.notes.create = vi.fn().mockResolvedValue(makeNote({ id }))
    updateView(entriesViewStore, { kind: 'audio' })
    const user = await renderPage()
    await user.click(screen.getByRole('button', { name: 'Neu erfassen' }))
    await user.click(screen.getByRole('menuitem', { name: action }))
    await waitFor(() => expect(revealStore.get().entries).toContain(id))
  })
})

describe('Befunde aus dem Review', () => {
  const working = makeSession({ id: 'w', title: 'Läuft', status: 'processing' })
  const done = { ...working, status: 'review' as const, wordCount: 5 }
  beforeEach(() => setup())

  async function finish(): Promise<void> {
    list.mockResolvedValue([done])
    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await screen.findByRole('button', { name: 'Läuft öffnen' })
  }

  it('behält beim Fertigwerden die Zeile und das offene Menü', async () => {
    setup([working], [])
    const user = await renderPage()
    const before = row('Läuft')
    await menuOf(user, 'Läuft')
    const item = screen.getByRole('menuitem', { name: 'Löschen' })
    item.focus()

    await finish()

    expect(row('Läuft')).toBe(before)
    expect(screen.getByRole('menuitem', { name: 'Löschen' })).toBe(item)
    expect(item).toHaveFocus()
  })

  it('behält beim Fertigwerden die offene Auswahl samt Eingabe und Fokus', async () => {
    setup([working], [])
    const user = await renderPage()
    await menuOf(user, 'Läuft')
    await user.click(screen.getByRole('menuitem', { name: 'Dossier zuordnen' }))
    const search = await screen.findByRole('textbox', { name: 'Patientendossier suchen' })
    await user.type(search, 'hof')

    await finish()

    expect(screen.getByRole('textbox', { name: 'Patientendossier suchen' })).toBe(search)
    expect(search).toHaveValue('hof')
    expect(search).toHaveFocus()
  })

  it('behält die geladene Liste, wenn das Nachladen scheitert', async () => {
    setup()
    await renderPage()
    list.mockRejectedValue(new Error('weg'))
    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(titles()).toHaveLength(3)
    expect(screen.queryByText('Einträge konnten nicht geladen werden')).toBeNull()
  })

  it('nennt fehlende Aufnahmen neben geladenen Notizen und lädt sie nochmals', async () => {
    list.mockRejectedValueOnce(new Error('weg'))
    const user = userEvent.setup()
    renderWithProviders(<SessionsPage />)
    await screen.findByText(/Die Aufnahmen und Dokumente konnten nicht geladen werden/)
    expect(titles()).toEqual(['Müde seit Mai'])
    await user.click(screen.getByRole('button', { name: 'Erneut laden' }))
    await waitFor(() => expect(titles()).toHaveLength(3))
  })

  it('zeigt die Fehlerseite, wenn gar nichts geladen werden kann', async () => {
    setup([], [])
    list.mockRejectedValue(new Error('weg'))
    renderWithProviders(<SessionsPage />)
    expect(await screen.findByText('Einträge konnten nicht geladen werden')).toBeInTheDocument()
  })

  it('lädt die Notizen auf «Erneut laden» nochmals', async () => {
    setup([talk], [])
    const notes = vi.fn().mockRejectedValueOnce(new Error('weg')).mockResolvedValue([note])
    window.api.notes.list = notes
    const user = await renderPage()
    await user.click(await screen.findByRole('button', { name: 'Erneut laden' }))
    await waitFor(() => expect(titles()).toContain('Müde seit Mai'))
    expect(screen.queryByText(/Die Notizen konnten nicht geladen werden/)).toBeNull()
  })

  it('zeigt alle importierten PDFs, auch wenn die Eingrenzung nur ein älteres verbirgt', async () => {
    updateView(entriesViewStore, { query: 'bericht' })
    requestReveal('entries', ['talk', 'report'])
    await renderPage()
    await waitFor(() => expect(titles()).toHaveLength(3))
    expect(entriesViewStore.get().query).toBe('')
    expect(revealStore.get().entries).toBeNull()
  })

  it('merkt noch nicht Geladenes vor, bis es kommt oder gelöscht wird', async () => {
    updateView(entriesViewStore, { kind: 'audio' })
    requestReveal('entries', ['talk', 'spaeter'])
    await renderPage()
    expect(revealStore.get().entries).toEqual(['spaeter'])
    expect(entriesViewStore.get().kind).toBe('audio')

    list.mockResolvedValue([talk, { ...report, id: 'spaeter' }])
    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(revealStore.get().entries).toBeNull())
    expect(entriesViewStore.get().kind).toBe('all')
  })

  it('merkt alle importierten PDFs zum Anzeigen vor', async () => {
    window.api.import.showPDFDialog = vi.fn().mockResolvedValue(['/tmp/a.pdf', '/tmp/b.pdf'])
    window.api.import.pdf = vi.fn().mockResolvedValue({
      sessions: [makeSession({ id: 'a' }), makeSession({ id: 'b' })],
      unassigned: [],
      failed: []
    })
    const user = await renderPage()
    await user.click(screen.getByRole('button', { name: 'Neu erfassen' }))
    await user.click(screen.getByRole('menuitem', { name: 'PDF importieren' }))
    await waitFor(() => expect(revealStore.get().entries).toEqual(['a', 'b']))
  })
})
