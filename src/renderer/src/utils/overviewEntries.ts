import { sessionTitleIn } from '../viewMode/sessionText'
import { groupSessionsByTime, GROUP_ORDER, type TimeGroup } from './groupSessionsByTime'
import { matchesWords, overviewCollator, searchKey } from './wordMatch'
import {
  NO_DOSSIER,
  type EntriesView,
  type EntryPeriod,
  type EntryStand
} from '../stores/overviews'
import type { SessionListItem } from '../../../shared/types/Dossier'
import type { NoteListItem } from '../../../shared/types/Note'
import type { ViewMode } from '../../../shared/types/ViewMode'

/** Filtern und Sortieren der Übersicht «Einträge». */

export type OverviewEntry = SessionListItem | NoteListItem

export interface PreparedEntry {
  id: string
  item: OverviewEntry
  /** Titel in der gewählten Ansicht. */
  title: string
  /** Titel und Namen der Dossiers, normalisiert. */
  key: string
  stand: EntryStand
  /** Laufende Aufnahme: immer sichtbar. */
  recording: boolean
  createdAt: string
  createdMs: number
}

export function entryTitle(item: OverviewEntry, mode: ViewMode): string {
  if (item.type === 'note') return mode === 'plain' ? item.heading : item.headingPseudo
  const title = sessionTitleIn(item, mode)
  return title.trim().length > 0 ? title : 'Unbenannter Eintrag'
}

export function entryStand(item: OverviewEntry): EntryStand {
  if (item.type === 'note') return 'done'
  switch (item.status) {
    case 'review':
      return 'done'
    case 'queued':
      return 'queued'
    case 'error':
      return 'error'
    case 'recording':
    case 'processing':
      return 'processing'
    default: {
      const unknown: never = item.status
      throw new Error(`Unknown status: ${String(unknown)}`)
    }
  }
}

export function prepareEntries(items: readonly OverviewEntry[], mode: ViewMode): PreparedEntry[] {
  return items.map((item) => {
    const title = entryTitle(item, mode)
    return {
      id: item.id,
      item,
      title,
      key: searchKey([title, ...item.dossiers.flatMap((d) => [d.firstName, d.lastName])]),
      stand: entryStand(item),
      recording: item.type !== 'note' && item.status === 'recording',
      createdAt: item.createdAt,
      createdMs: Date.parse(item.createdAt)
    }
  })
}

const PERIOD_DAYS_BACK: Record<EntryPeriod, number> = { today: 0, week: 6, month: 29 }

/** Beginn des Zeitraums: Kalendertage in Lokalzeit, «today» = Tagesbeginn (ms). */
export function periodStart(period: EntryPeriod, today: number): number {
  const date = new Date(today)
  date.setDate(date.getDate() - PERIOD_DAYS_BACK[period])
  return date.getTime()
}

export function isEntriesNarrowed(view: EntriesView): boolean {
  return (
    view.query.trim().length > 0 ||
    view.kind !== 'all' ||
    view.dossiers.length > 0 ||
    view.period !== null ||
    view.stands.length > 0
  )
}

/** Erfüllt der Eintrag jede Eingrenzung? Bei mehreren Werten eines Filters genügt einer. */
export function matchesEntry(
  entry: PreparedEntry,
  view: EntriesView,
  words: readonly string[],
  today: number
): boolean {
  if (view.kind !== 'all' && entry.item.type !== view.kind) return false
  if (view.stands.length > 0 && !view.stands.includes(entry.stand)) return false
  if (view.period !== null && !(entry.createdMs >= periodStart(view.period, today))) return false
  if (view.dossiers.length > 0) {
    const own = entry.item.dossiers
    const hit =
      own.length === 0
        ? view.dossiers.includes(NO_DOSSIER)
        : own.some((d) => view.dossiers.includes(d.id))
    if (!hit) return false
  }
  return matchesWords(entry.key, words)
}

export function sortEntries(
  entries: readonly PreparedEntry[],
  sort: EntriesView['sort']
): PreparedEntry[] {
  const newest = (a: PreparedEntry, b: PreparedEntry): number =>
    b.createdAt.localeCompare(a.createdAt)
  const sorted = [...entries]
  if (sort === 'title') {
    return sorted.sort((a, b) => overviewCollator.compare(a.title, b.title) || newest(a, b))
  }
  return sorted.sort(sort === 'oldest' ? (a, b) => newest(b, a) : newest)
}

export interface EntrySection {
  /** null: ohne Überschrift (Sortierung nach Titel). */
  group: TimeGroup | null
  entries: PreparedEntry[]
}

/** Zeitliche Abschnitte bei beiden Datumssortierungen, in der Richtung der Sortierung. */
export function sectionEntries(
  sorted: PreparedEntry[],
  sort: EntriesView['sort'],
  today: number
): EntrySection[] {
  if (sort === 'title') return sorted.length > 0 ? [{ group: null, entries: sorted }] : []
  const grouped = groupSessionsByTime(sorted, new Date(today))
  const order = sort === 'oldest' ? [...GROUP_ORDER].reverse() : GROUP_ORDER
  return order.flatMap((group) => {
    const entries = grouped.get(group)
    return entries ? [{ group, entries }] : []
  })
}
