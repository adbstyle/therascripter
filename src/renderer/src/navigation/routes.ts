/**
 * Seiten der App (Epic #192). Die Suche (#209/#211) ergänzt die Suche im
 * Patientendossier und Fundstellen als `focus` einer Sitzung.
 */

import type { LiteratureFocus } from '../../../shared/types/Literature'
import type { SearchFocus } from '../../../shared/types/Search'

/**
 * Stelle in einer Sitzung, zu der gesprungen wird (#209 AK 11): eine
 * Fundstelle der Suche (Titel, Zusammenfassung oder Absätze mit Markierungen)
 * oder ein Absatz.
 */
export type SessionFocus =
  | SearchFocus
  /**
   * Treffer aus einem früheren Stand der Sitzung (#212 AK 1): Absätze und
   * Bereiche gelten für die alte Fassung — die Stelle wird über den Anker im
   * aktuellen Dokument gesucht.
   */
  | (Extract<SearchFocus, { kind: 'hit' }> & { fromEarlierVersion: true })
  | { kind: 'paragraph'; index: number }

export type Route =
  | { kind: 'sessions' }
  | { kind: 'dossiers' }
  | { kind: 'dossier'; dossierId: string }
  /** Suche nur in diesem Patientendossier (#211). */
  | { kind: 'dossierSearch'; dossierId: string }
  /**
   * `dossierId`: Patientendossier, aus dessen Sicht die Sitzung ihre Sprecher
   * benennt; fehlt es, wählt der Editor die Sicht selbst.
   */
  | { kind: 'session'; sessionId: string; dossierId?: string; focus?: SessionFocus }
  /** `focus`: Fundstelle der Suche im Text der Notiz. */
  | { kind: 'note'; noteId: string; focus?: SessionFocus }
  /** Übersicht der Fachliteratur (#278). */
  | { kind: 'literature' }
  /**
   * Leseseite eines Werks; `focus`: Fundstelle der Suche (#282), `tab`: Tab der
   * Seitenleiste beim Öffnen (#279). Beides gilt einmal.
   */
  | { kind: 'literatureWork'; workId: string; focus?: LiteratureFocus; tab?: 'links' }
  /**
   * Suche in einem Werk, ohne `workId` in der ganzen Bibliothek (#282).
   * `fromWorkId`: the library search was reached from this work and can go back.
   */
  | { kind: 'literatureSearch'; workId?: string; fromWorkId?: string }

export type RouteKind = Route['kind']

/** Startseite der App und Ziel, wenn der Verlauf nichts mehr hergibt. */
export const HOME_ROUTE: Route = { kind: 'sessions' }

/**
 * Eindeutiger Schlüssel der Seite. `focus` und `dossierId` einer Sitzung
 * gehören bewusst nicht dazu (wie `focus` eines Werks): ein Sprung an eine
 * andere Stelle oder die Sicht eines anderen Dossiers ist keine neue Seite.
 */
export function routeKey(route: Route): string {
  switch (route.kind) {
    case 'sessions':
    case 'dossiers':
    case 'literature':
      return route.kind
    case 'dossier':
      return `dossier:${route.dossierId}`
    case 'dossierSearch':
      return `dossierSearch:${route.dossierId}`
    case 'session':
      return `session:${route.sessionId}`
    case 'note':
      return `note:${route.noteId}`
    case 'literatureWork':
      return `literatureWork:${route.workId}`
    case 'literatureSearch':
      return route.workId === undefined ? route.kind : `literatureSearch:${route.workId}`
    default: {
      const unknown: never = route
      throw new Error(`Unknown route: ${JSON.stringify(unknown)}`)
    }
  }
}

export function sameRoute(a: Route, b: Route): boolean {
  return routeKey(a) === routeKey(b)
}
