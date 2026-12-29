import { useSyncExternalStore } from 'react'
import { createValueStore, type WritableValueStore } from '../utils/valueStore'

/**
 * Eingrenzung und Sortierung der drei Übersichten (Epic «Übersichten»): nur im
 * Speicher des Renderers, bis zum Beenden der App. Nichts davon geht auf die
 * Platte oder in ein Protokoll.
 */

export type OverviewName = 'entries' | 'dossiers' | 'literature'

/** Wert des Dossier-Filters für «Ohne Dossier». */
export const NO_DOSSIER = 'none'

export type EntryKindTab = 'all' | 'audio' | 'pdf' | 'note'
export type EntryPeriod = 'today' | 'week' | 'month'
export type EntryStand = 'done' | 'queued' | 'processing' | 'error'
export type EntrySort = 'newest' | 'oldest' | 'title'

export interface EntriesView {
  query: string
  kind: EntryKindTab
  dossiers: readonly string[]
  period: EntryPeriod | null
  stands: readonly EntryStand[]
  sort: EntrySort
}

export interface DossiersView {
  query: string
  tab: 'all' | 'empty'
  sort: 'recent' | 'name' | 'count'
}

export type LiteratureStand = 'done' | 'queued' | 'processing' | 'partial' | 'unreadable' | 'error'

export interface LiteratureView {
  query: string
  tab: 'all' | 'linked' | 'unlinked'
  dossiers: readonly string[]
  stands: readonly LiteratureStand[]
  sort: 'newest' | 'title' | 'author'
}

const INITIAL_ENTRIES: EntriesView = {
  query: '',
  kind: 'all',
  dossiers: [],
  period: null,
  stands: [],
  sort: 'newest'
}
const INITIAL_DOSSIERS: DossiersView = { query: '', tab: 'all', sort: 'recent' }
const INITIAL_LITERATURE: LiteratureView = {
  query: '',
  tab: 'all',
  dossiers: [],
  stands: [],
  sort: 'newest'
}

export const entriesViewStore = createValueStore<EntriesView>(INITIAL_ENTRIES)
export const dossiersViewStore = createValueStore<DossiersView>(INITIAL_DOSSIERS)
export const literatureViewStore = createValueStore<LiteratureView>(INITIAL_LITERATURE)

export function useOverviewStore<T>(store: WritableValueStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get)
}

export function updateView<T>(store: WritableValueStore<T>, patch: Partial<T>): void {
  store.set({ ...store.get(), ...patch })
}

/** Die ganze Eingrenzung aufgehoben (Suchbegriff, Hauptauswahl, Filter); Sortierung bleibt. */
export function clearedEntriesView(view: EntriesView): EntriesView {
  return { ...INITIAL_ENTRIES, sort: view.sort }
}
export function clearedDossiersView(view: DossiersView): DossiersView {
  return { ...INITIAL_DOSSIERS, sort: view.sort }
}
export function clearedLiteratureView(view: LiteratureView): LiteratureView {
  return { ...INITIAL_LITERATURE, sort: view.sort }
}

export function clearNarrowing(name: OverviewName): void {
  switch (name) {
    case 'entries':
      entriesViewStore.set(clearedEntriesView(entriesViewStore.get()))
      return
    case 'dossiers':
      dossiersViewStore.set(clearedDossiersView(dossiersViewStore.get()))
      return
    case 'literature':
      literatureViewStore.set(clearedLiteratureView(literatureViewStore.get()))
      return
    default: {
      const unknown: never = name
      throw new Error(`Unknown overview: ${String(unknown)}`)
    }
  }
}

/** Nur die Filter; Suchbegriff, Hauptauswahl und Sortierung bleiben. */
export function resetEntriesFilters(): void {
  updateView(entriesViewStore, { dossiers: [], period: null, stands: [] })
}
export function resetLiteratureFilters(): void {
  updateView(literatureViewStore, { dossiers: [], stands: [] })
}

/** Gelöschte Patientendossiers verschwinden aus den Filtern. */
export function purgeDeletedDossiersFromOverviews(deletedIds: readonly string[]): void {
  if (deletedIds.length === 0) return
  const deleted = new Set(deletedIds)
  const entries = entriesViewStore.get()
  if (entries.dossiers.some((id) => deleted.has(id))) {
    updateView(entriesViewStore, { dossiers: entries.dossiers.filter((id) => !deleted.has(id)) })
  }
  const literature = literatureViewStore.get()
  if (literature.dossiers.some((id) => deleted.has(id))) {
    updateView(literatureViewStore, {
      dossiers: literature.dossiers.filter((id) => !deleted.has(id))
    })
  }
}

type Reveals = Readonly<Record<OverviewName, readonly string[] | null>>

const NO_REVEALS: Reveals = { entries: null, dossiers: null, literature: null }

export const revealStore = createValueStore<Reveals>(NO_REVEALS)

/**
 * Gerade erfasste oder von ausserhalb anzuzeigende Objekte (ein Import: alle).
 * Die Übersicht löst den Wunsch ein, sobald sie sie geladen hat: verbirgt die
 * Eingrenzung eines davon, wird sie ganz aufgehoben.
 */
export function requestReveal(overview: OverviewName, ids: string | readonly string[]): void {
  revealStore.set({ ...revealStore.get(), [overview]: typeof ids === 'string' ? [ids] : ids })
}

/** Eingelöste oder inzwischen gelöschte Objekte aus dem Wunsch nehmen. */
export function consumeReveal(overview: OverviewName, ids: string | readonly string[]): void {
  const pending = revealStore.get()[overview]
  if (!pending) return
  const done = new Set(typeof ids === 'string' ? [ids] : ids)
  const rest = pending.filter((id) => !done.has(id))
  if (rest.length === pending.length) return
  revealStore.set({ ...revealStore.get(), [overview]: rest.length > 0 ? rest : null })
}

/** Nur für Tests. */
export function _resetOverviewsForTests(): void {
  entriesViewStore.set(INITIAL_ENTRIES)
  dossiersViewStore.set(INITIAL_DOSSIERS)
  literatureViewStore.set(INITIAL_LITERATURE)
  revealStore.set(NO_REVEALS)
}
