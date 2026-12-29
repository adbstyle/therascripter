import { normalizeDossierKey } from '../../../shared/utils/dossier-normalize'

/** Die eine Sortierregel der Übersichten: Umlaute und Ziffern wie erwartet. */
export const overviewCollator = new Intl.Collator('de-CH', { numeric: true })

/** Suchschlüssel eines Objekts aus mehreren Teilen (Titel, Namen, ID …). */
export function searchKey(parts: readonly string[]): string {
  return parts.map(normalizeDossierKey).join('\n')
}

/**
 * Wörter einer Anfrage, gleich normalisiert wie die Schlüssel. Komma und
 * Strichpunkt trennen wie ein Leerzeichen: «Hofer, Lukas» steht so in der Liste.
 */
export function queryWords(query: string): string[] {
  return normalizeDossierKey(query)
    .split(/[\s,;]+/)
    .filter(Boolean)
}

/** Jedes Wort muss irgendwo im Schlüssel vorkommen, in beliebiger Reihenfolge. */
export function matchesWords(key: string, words: readonly string[]): boolean {
  return words.every((word) => key.includes(word))
}
