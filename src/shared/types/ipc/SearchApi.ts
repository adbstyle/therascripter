import type {
  RecentSearchQuery,
  SearchAvailability,
  SearchQueryInput,
  SearchQueryResult,
  SearchScope
} from '../Search'

/**
 * Suche (Epic #192 — #209, #210, #211).
 */
export interface SearchApi {
  /**
   * Beim Öffnen der Suche: Stand des Suchmodells (#210 AK 4/5) und der Suche
   * nach Bedeutung; lädt das Suchmodell und die Vektoren vor (#209 AK 16).
   */
  open(input?: { scope?: SearchScope }): Promise<SearchAvailability>
  /** «Erneut versuchen», wenn das Suchmodell nicht geladen werden konnte (#210 AK 5). */
  retryModel(): Promise<SearchAvailability>
  /** Verfügbarkeit hat sich geändert (z. B. Download-Fortschritt). Gibt die Abmeldung zurück. */
  onAvailabilityChanged(callback: (availability: SearchAvailability) => void): () => void
  /** Patientendossiers und exakte Treffer; `semantic` meldet den Stand der Suche nach Bedeutung. */
  query(input: SearchQueryInput): Promise<SearchQueryResult>
  /** Die fünf letzten Suchanfragen, neueste zuerst (#209 AK 27). */
  recentList(): Promise<RecentSearchQuery[]>
  /** Nur aus der Suche über alle Inhalte aufrufen (#211 OOS 3). */
  recentRemember(query: string): Promise<void>
  /** «Verlauf löschen» (#209 AK 28). */
  recentClear(): Promise<void>
  /**
   * Suche nach Bedeutung samt exakten Treffern, gerankt (PR S4). Nach
   * `query` mit `semantic: 'pending'` aufrufen; eine neuere Anfrage desselben
   * Fensters löst eine ältere ab ('superseded').
   */
  semantic(input: SearchQueryInput): Promise<SearchQueryResult>
}
