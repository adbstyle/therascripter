import { matchesWords, overviewCollator, searchKey } from './wordMatch'
import { localTodayIso } from '../../../shared/utils/calendar-date'
import type { DossiersView } from '../stores/overviews'
import type { DossierListItem } from '../../../shared/types/Dossier'

/** Filtern und Sortieren der Übersicht «Patientendossiers». */

export interface PreparedOverviewDossier {
  id: string
  item: DossierListItem
  /** Vorname, Nachname und Dossier-ID (mit und ohne Bindestrich), normalisiert. */
  key: string
  /** Jüngster Eintrag; ohne Einträge der lokale Tag der Anlage (`YYYY-MM-DD`). */
  recentDay: string
}

export function prepareOverviewDossiers(
  items: readonly DossierListItem[]
): PreparedOverviewDossier[] {
  return items.map((item) => ({
    id: item.id,
    item,
    key: searchKey([item.firstName, item.lastName, item.publicId, item.publicId.replace(/-/g, '')]),
    recentDay: item.lastEntryDay ?? localTodayIso(new Date(item.createdAt))
  }))
}

export function isDossiersNarrowed(view: DossiersView): boolean {
  return view.query.trim().length > 0 || view.tab !== 'all'
}

export function matchesDossier(
  dossier: PreparedOverviewDossier,
  view: DossiersView,
  words: readonly string[]
): boolean {
  if (view.tab === 'empty' && dossier.item.entryCount > 0) return false
  return matchesWords(dossier.key, words)
}

export function sortDossiers(
  dossiers: readonly PreparedOverviewDossier[],
  sort: DossiersView['sort']
): PreparedOverviewDossier[] {
  const name = (a: PreparedOverviewDossier, b: PreparedOverviewDossier): number =>
    overviewCollator.compare(a.item.lastName, b.item.lastName) ||
    overviewCollator.compare(a.item.firstName, b.item.firstName)
  const compare = {
    recent: (a: PreparedOverviewDossier, b: PreparedOverviewDossier) =>
      b.recentDay.localeCompare(a.recentDay) || name(a, b),
    name,
    count: (a: PreparedOverviewDossier, b: PreparedOverviewDossier) =>
      b.item.entryCount - a.item.entryCount || name(a, b)
  }[sort]
  return [...dossiers].sort(compare)
}
