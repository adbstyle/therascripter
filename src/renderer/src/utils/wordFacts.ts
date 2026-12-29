/**
 * «N Wörter» und «N Pseudonymisierungen» — für Sitzungen und Notizen gleich.
 * Die Pseudonymisierungen erscheinen erst ab 1 (0 ist kein Hinweis).
 */
export function wordFacts(wordCount: number, anonymizationCount: number): string[] {
  const facts = [`${wordCount.toLocaleString('de-CH')} ${wordCount === 1 ? 'Wort' : 'Wörter'}`]
  if (anonymizationCount > 0) {
    facts.push(
      `${anonymizationCount.toLocaleString('de-CH')} ${
        anonymizationCount === 1 ? 'Pseudonymisierung' : 'Pseudonymisierungen'
      }`
    )
  }
  return facts
}
