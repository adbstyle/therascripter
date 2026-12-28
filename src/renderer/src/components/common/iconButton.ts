/**
 * Rahmenlose Symbol-Knöpfe. Farben getrennt, weil Löschen, gedrückte und
 * Klartext-Knöpfe eigene tragen und Tailwind-Klassen nicht gegeneinander
 * gewinnen sollen.
 */
export const ICON_BUTTON_BASE =
  'titlebar-no-drag inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

export const ICON_BUTTON = `${ICON_BUTTON_BASE} text-text-secondary hover:bg-surface-2 hover:text-text-primary`
