import type { ViewMode } from '../../../shared/types/ViewMode'
import { ICON_BUTTON_BASE } from '../components/common/iconButton'

/**
 * Farben der Kopier-Knöpfe (Editor #246, Patientendossier #247): in Klartext
 * die Warnfarbe samt Rahmen des Umschalters, weil Originalnamen kopiert werden.
 */
export function copyButtonColors(viewMode: ViewMode): string {
  return viewMode === 'plain'
    ? 'border border-warning-border bg-warning-bg text-warning-text hover:bg-warning-bg/70'
    : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'
}

/** Einzelner Kopier-Knopf nur als Symbol. */
export function copyButtonClass(viewMode: ViewMode): string {
  return `${ICON_BUTTON_BASE} ${copyButtonColors(viewMode)}`
}

export function fileCopyLabel(viewMode: ViewMode): string {
  return viewMode === 'plain' ? 'Klartext als Datei kopieren' : 'Pseudonymisiert als Datei kopieren'
}
