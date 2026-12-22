import type { ViewMode } from '../../../shared/types/ViewMode'

/**
 * Kopier-Knöpfe nur als Symbol (Editor #246, Patientendossier #247): in
 * Klartext mit der Warnfarbe des Umschalters, weil Originalnamen kopiert werden.
 */
export function copyButtonClass(viewMode: ViewMode): string {
  return `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
    viewMode === 'plain'
      ? 'border-warning-border bg-warning-bg text-warning-text hover:bg-warning-bg/70'
      : 'border-border-strong bg-surface-0 text-text-secondary hover:bg-surface-1'
  }`
}

export function fileCopyLabel(viewMode: ViewMode): string {
  return viewMode === 'plain' ? 'Klartext als Datei kopieren' : 'Pseudonymisiert als Datei kopieren'
}

/** Schluss des Tooltips: was an Stelle der Namen in der Kopie steht. */
export function copyDetail(viewMode: ViewMode): string {
  return viewMode === 'plain' ? 'mit den Originalnamen' : 'mit Platzhaltern'
}
