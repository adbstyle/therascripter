/** Meldungen beim Hinzufügen von Werken (#278). */

export const LITERATURE_IMPORT_FAILED = 'Die Dateien konnten nicht hinzugefügt werden.'

export function literatureAddedNotice(count: number): string {
  return count === 1 ? '1 Werk hinzugefügt.' : `${count} Werke hinzugefügt.`
}

/** Überschrift der Liste mit den Gründen. */
export function literatureFailedTitle(count: number): string {
  return count === 1
    ? '1 Datei wurde nicht hinzugefügt'
    : `${count} Dateien wurden nicht hinzugefügt`
}

/** Hinweis, wenn der USER die Liste gerade nicht vor sich hat. */
export function literatureFailedNotice(count: number): string {
  const reasons = count === 1 ? 'Der Grund steht' : 'Die Gründe stehen'
  return `${literatureFailedTitle(count)}. ${reasons} unter «Fachliteratur».`
}
