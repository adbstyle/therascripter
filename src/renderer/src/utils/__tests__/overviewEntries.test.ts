import {
  entryStand,
  isEntriesNarrowed,
  matchesEntry,
  periodStart,
  prepareEntries,
  sectionEntries,
  sortEntries
} from '../overviewEntries'
import { queryWords } from '../wordMatch'
import { NO_DOSSIER, type EntriesView } from '../../stores/overviews'
import { makeSession } from '../../test/mockApi'
import { makeNoteListItem } from '../../test/noteFixtures'
import { makeDossierRef } from '../../test/dossierFixtures'

const today = new Date(2026, 11, 29).getTime()
const at = (month: number, day: number, hour = 12): string =>
  new Date(2026, month - 1, day, hour).toISOString()

const view = (patch: Partial<EntriesView> = {}): EntriesView => ({
  query: '',
  kind: 'all',
  dossiers: [],
  period: null,
  stands: [],
  sort: 'newest',
  ...patch
})

const hofer = makeDossierRef({ id: 'h', firstName: 'Lukas', lastName: 'Hofer' })
const items = prepareEntries(
  [
    makeSession({ id: 'audio', title: 'Erstgespräch', createdAt: at(12, 29), dossiers: [hofer] }),
    makeSession({
      id: 'pdf',
      type: 'pdf',
      title: 'Bericht 10',
      status: 'error',
      createdAt: at(12, 23)
    }),
    makeSession({ id: 'run', title: 'Bericht 2', status: 'processing', createdAt: at(11, 30) }),
    makeNoteListItem({ id: 'note', heading: 'Zettel', createdAt: at(11, 29) })
  ],
  'plain'
)

const ids = (patch: Partial<EntriesView>): string[] =>
  items
    .filter((e) => matchesEntry(e, view(patch), queryWords(patch.query ?? ''), today))
    .map((e) => e.id)

describe('overviewEntries', () => {
  it('sucht in Titel und Namen der Dossiers (AK 1/2)', () => {
    expect(ids({ query: 'hofer erst' })).toEqual(['audio'])
    expect(ids({ query: 'zettel' })).toEqual(['note'])
  })

  it('nimmt den Titel der gewählten Ansicht', () => {
    const session = makeSession({ title: '[PERSON 1]', titlePlain: 'Ruth' })
    const note = makeNoteListItem({ heading: 'Ruth', headingPseudo: '[PERSON 1]' })
    const pseudo = prepareEntries([session, note], 'pseudonymized')
    expect(pseudo.map((e) => e.title)).toEqual(['[PERSON 1]', '[PERSON 1]'])
    expect(pseudo.some((e) => e.key.includes('ruth'))).toBe(false)
  })

  it('grenzt auf Art, Dossier und «Ohne Dossier» ein (AK 3/4)', () => {
    expect(ids({ kind: 'note' })).toEqual(['note'])
    expect(ids({ dossiers: ['h'] })).toEqual(['audio'])
    expect(ids({ dossiers: ['h', NO_DOSSIER] })).toEqual(['audio', 'pdf', 'run', 'note'])
    expect(ids({ dossiers: [NO_DOSSIER] })).toEqual(['pdf', 'run', 'note'])
  })

  it('zählt Zeiträume in Kalendertagen samt heute (AK 5)', () => {
    expect(periodStart('week', today)).toBe(new Date(2026, 11, 23).getTime())
    expect(ids({ period: 'today' })).toEqual(['audio'])
    expect(ids({ period: 'week' })).toEqual(['audio', 'pdf'])
    expect(ids({ period: 'month' })).toEqual(['audio', 'pdf', 'run'])
  })

  it('grenzt auf Stände ein, Notizen gelten als fertig (AK 6)', () => {
    expect(ids({ stands: ['done'] })).toEqual(['audio', 'note'])
    expect(ids({ stands: ['error', 'processing'] })).toEqual(['pdf', 'run'])
    expect(entryStand(makeSession({ status: 'queued' }))).toBe('queued')
    expect(entryStand(makeSession({ status: 'recording' }))).toBe('processing')
  })

  it('verlangt jede Eingrenzung (AK 7)', () => {
    expect(ids({ kind: 'audio', stands: ['done'], dossiers: ['h'] })).toEqual(['audio'])
    expect(ids({ kind: 'note', dossiers: ['h'] })).toEqual([])
  })

  it('sortiert in beiden Richtungen und nach Titel (AK 8)', () => {
    const order = (sort: EntriesView['sort']): string[] => sortEntries(items, sort).map((e) => e.id)
    expect(order('newest')).toEqual(['audio', 'pdf', 'run', 'note'])
    expect(order('oldest')).toEqual(['note', 'run', 'pdf', 'audio'])
    expect(order('title')).toEqual(['run', 'pdf', 'audio', 'note'])
  })

  it('bildet Abschnitte nur bei den Datumssortierungen (PC 4)', () => {
    const groups = (sort: EntriesView['sort']): (string | null)[] =>
      sectionEntries(sortEntries(items, sort), sort, today).map((s) => s.group)
    expect(groups('newest')).toEqual(['Heute', 'Letzte Woche', 'Älter'])
    expect(groups('oldest')).toEqual(['Älter', 'Letzte Woche', 'Heute'])
    expect(groups('title')).toEqual([null])
    expect(sectionEntries([], 'title', today)).toEqual([])
  })

  it('erkennt jede Art der Eingrenzung, nicht die Sortierung (AK 9)', () => {
    expect(isEntriesNarrowed(view({ sort: 'title' }))).toBe(false)
    for (const patch of [
      { query: 'a' },
      { kind: 'pdf' },
      { dossiers: ['h'] },
      { period: 'week' },
      { stands: ['done'] }
    ] as Partial<EntriesView>[]) {
      expect(isEntriesNarrowed(view(patch))).toBe(true)
    }
  })
})
