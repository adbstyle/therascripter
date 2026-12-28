import type { ViewMode } from '../../../shared/types/ViewMode'

/**
 * Farben der Kopier-Knöpfe (Editor #246, Patientendossier #247): in Klartext
 * die Warnfarbe des Umschalters, weil Originalnamen kopiert werden.
 */
export function copyButtonColors(viewMode: ViewMode): string {
  return viewMode === 'plain'
    ? 'border-warning-border bg-warning-bg text-warning-text hover:bg-warning-bg/70'
    : 'border-border-strong bg-surface-0 text-text-secondary hover:bg-surface-1'
}

/** Einzelner Kopier-Knopf nur als Symbol. */
export function copyButtonClass(viewMode: ViewMode): string {
  return `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${copyButtonColors(viewMode)}`
}

export function fileCopyLabel(viewMode: ViewMode): string {
  return viewMode === 'plain' ? 'Klartext als Datei kopieren' : 'Pseudonymisiert als Datei kopieren'
}
