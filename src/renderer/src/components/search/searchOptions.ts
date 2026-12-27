import type {
  RecentSearchQuery,
  SearchDocumentResult,
  LiteratureHit,
  LiteratureWorkResult,
  SearchDossierResult,
  SearchHit,
  SearchQueryResult
} from '../../../../shared/types/Search'
import type { SpeakerNames } from '../../../../shared/types/Speakers'
import { resolveSpeakerName, speakerKeyFromLabel } from '../../../../shared/utils/speakerNames'
import type { Route, SessionFocus } from '../../navigation/routes'

/**
 * Einträge der Trefferliste in Anzeigereihenfolge (#209): ↑/↓ gehen durch
 * alle, ↵ öffnet den ausgewählten. Dossiers stehen getrennt und vor den
 * Inhalten (AK 24); je Sitzung bzw. PDF-Dokument ein Kopf (öffnet das
 * Dokument) und bis zu drei Fundstellen (öffnen die Stelle).
 */
export type SearchOption =
  | { key: string; kind: 'recent'; query: string }
  | { key: string; kind: 'dossier'; dossier: SearchDossierResult }
  | { key: string; kind: 'document'; doc: SearchDocumentResult }
  | { key: string; kind: 'hit'; doc: SearchDocumentResult; hit: SearchHit; index: number }
  | LiteratureOption

/** Fachliteratur (#282): the head of a work (opens it) and its passages (open the place). */
export type LiteratureOption =
  | { key: string; kind: 'work'; work: LiteratureWorkResult }
  | { key: string; kind: 'passage'; work: LiteratureWorkResult; hit: LiteratureHit }

/** `heads` false: the search inside one work lists its passages only. */
export function literatureOptions(
  works: readonly LiteratureWorkResult[],
  { heads }: { heads: boolean }
): LiteratureOption[] {
  const options: LiteratureOption[] = []
  for (const work of works) {
    if (heads) options.push({ key: `work:${work.id}`, kind: 'work', work })
    work.hits
      .filter((hit) => hit.field === 'body')
      .forEach((hit, index) => {
        options.push({ key: `passage:${work.id}:${index}`, kind: 'passage', work, hit })
      })
  }
  return options
}

export function literatureRoute(option: LiteratureOption): Route {
  const route: Route = { kind: 'literatureWork', workId: option.work.id }
  return option.kind === 'passage' && option.hit.focus
    ? { ...route, focus: option.hit.focus }
    : route
}

export function recentOptions(recent: RecentSearchQuery[]): SearchOption[] {
  return recent.map((r, i) => ({ key: `recent:${i}`, kind: 'recent', query: r.query }))
}

export function resultOptions(
  result: SearchQueryResult | null,
  { includeDossiers }: { includeDossiers: boolean }
): SearchOption[] {
  if (!result) return []
  const options: SearchOption[] = []
  if (includeDossiers) {
    for (const dossier of result.dossiers) {
      options.push({ key: `dossier:${dossier.id}`, kind: 'dossier', dossier })
    }
  }
  for (const doc of result.results) {
    options.push({ key: `doc:${doc.id}`, kind: 'document', doc })
    doc.hits.forEach((hit, index) => {
      options.push({ key: `hit:${doc.id}:${index}`, kind: 'hit', doc, hit, index })
    })
  }
  return options
}

/** Nächster Eintrag für ↑/↓; ohne Auswahl beginnt ↓ oben und ↑ unten. */
export function moveActive(
  options: SearchOption[],
  activeKey: string | null,
  direction: 1 | -1
): string | null {
  if (options.length === 0) return null
  const index = activeKey === null ? -1 : options.findIndex((o) => o.key === activeKey)
  if (index < 0) return options[direction === 1 ? 0 : options.length - 1].key
  const next = Math.min(options.length - 1, Math.max(0, index + direction))
  return options[next].key
}

export const UNTITLED_DOCUMENT = 'Eintrag ohne Titel'

/** Id eines Eintrags für `aria-activedescendant`. */
export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`
}

/**
 * Stelle des Treffers links: Titel, Zusammenfassung, Sprecher · Zeit; PDFs ohne Seite.
 * Der Treffer kennt nur das gespeicherte Label («Person B»), `names` den aktuellen Namen.
 */
export function hitLabel(
  hit: SearchHit,
  type: SearchDocumentResult['type'],
  names?: SpeakerNames
): string {
  if (hit.field === 'title') return 'Titel'
  if (hit.field === 'summary') return 'Zusammenfassung'
  const label = hit.label.speaker
  const speaker = label && resolveSpeakerName(speakerKeyFromLabel(label), label, names)
  const parts = [speaker, hit.label.timestamp].filter(Boolean)
  if (parts.length > 0) return parts.join(' · ')
  return type === 'audio' ? 'Transkript' : 'Textstelle'
}

/**
 * Ziel eines Dokuments bzw. einer Fundstelle; Treffer alter Fassungen suchen
 * über den Anker (#212). `dossierId`: Sicht der Sitzung aus der Dossier-Suche.
 */
export function documentRoute(
  doc: SearchDocumentResult,
  hit?: SearchHit,
  dossierId?: string
): Route {
  if (doc.type === 'note') {
    return { kind: 'note', noteId: doc.id, ...(hit ? { focus: hitRouteFocus(hit) } : {}) }
  }
  const route: Route = { kind: 'session', sessionId: doc.id, ...(dossierId ? { dossierId } : {}) }
  return hit ? { ...route, focus: hitRouteFocus(hit) } : route
}

function hitRouteFocus(hit: SearchHit): SessionFocus {
  const focus = hit.focus as SessionFocus
  return hit.fromEarlierVersion && focus.kind === 'hit'
    ? { ...focus, fromEarlierVersion: true }
    : focus
}

/** Sitzungen und PDF-Dokumente unter den Treffern (Notizen haben keine Sprecher). */
export function resultSessionIds(result: SearchQueryResult | null): string[] {
  return result?.results.filter((doc) => doc.type !== 'note').map((doc) => doc.id) ?? []
}

/** Zähler gerenderter Zeilen — nur für den Leistungstest (#209, Review S5). */
export const searchRowRenders = { count: 0 }
