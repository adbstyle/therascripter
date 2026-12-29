import { matchesWords, overviewCollator, searchKey } from './wordMatch'
import { NO_DOSSIER, type LiteratureStand, type LiteratureView } from '../stores/overviews'
import type { LiteratureListItem } from '../../../shared/types/Literature'

/** Filtern und Sortieren der Übersicht «Fachliteratur». */

export interface PreparedOverviewWork {
  id: string
  item: LiteratureListItem
  /** Titel und Autor:in, normalisiert. */
  key: string
  stand: LiteratureStand
  linked: boolean
}

/** Aus derselben Quelle wie die Zeile zum Stand (`workStatus`). */
export function workStand(
  item: Pick<LiteratureListItem, 'processing' | 'readability'>
): LiteratureStand {
  switch (item.processing.state) {
    case 'running':
      return 'processing'
    case 'waiting':
      return 'queued'
    case 'failed':
      return 'error'
    case 'ready':
      if (item.readability === 'none') return 'unreadable'
      return item.readability === 'partial' ? 'partial' : 'done'
    default: {
      const unknown: never = item.processing
      throw new Error(`Unknown processing state: ${JSON.stringify(unknown)}`)
    }
  }
}

export function prepareWorks(items: readonly LiteratureListItem[]): PreparedOverviewWork[] {
  return items.map((item) => ({
    id: item.id,
    item,
    key: searchKey([item.title, item.author]),
    stand: workStand(item),
    linked: item.dossiers.length > 0 || item.entries.length > 0
  }))
}

export function isWorksNarrowed(view: LiteratureView): boolean {
  return (
    view.query.trim().length > 0 ||
    view.tab !== 'all' ||
    view.dossiers.length > 0 ||
    view.stands.length > 0
  )
}

export function matchesWork(
  work: PreparedOverviewWork,
  view: LiteratureView,
  words: readonly string[]
): boolean {
  if (view.tab !== 'all' && work.linked !== (view.tab === 'linked')) return false
  if (view.stands.length > 0 && !view.stands.includes(work.stand)) return false
  if (view.dossiers.length > 0) {
    const own = work.item.dossierIds
    const hit =
      own.length === 0
        ? view.dossiers.includes(NO_DOSSIER)
        : own.some((id) => view.dossiers.includes(id))
    if (!hit) return false
  }
  return matchesWords(work.key, words)
}

export function sortWorks(
  works: readonly PreparedOverviewWork[],
  sort: LiteratureView['sort']
): PreparedOverviewWork[] {
  const title = (a: PreparedOverviewWork, b: PreparedOverviewWork): number =>
    overviewCollator.compare(a.item.title, b.item.title)
  const compare = {
    newest: (a: PreparedOverviewWork, b: PreparedOverviewWork) =>
      b.item.createdAt.localeCompare(a.item.createdAt),
    title,
    // Ohne Autor:in zuletzt
    author: (a: PreparedOverviewWork, b: PreparedOverviewWork) =>
      Number(!a.item.author) - Number(!b.item.author) ||
      overviewCollator.compare(a.item.author, b.item.author) ||
      title(a, b)
  }[sort]
  return [...works].sort(compare)
}
