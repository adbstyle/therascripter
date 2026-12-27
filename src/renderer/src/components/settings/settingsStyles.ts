/**
 * Knopfklassen des Einstellungsfensters. Eigene Datei, weil Komponentendateien
 * nur Komponenten exportieren (react-refresh).
 */
const BASE =
  'inline-flex h-[30px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50'

export const settingsButton = `${BASE} border-border-strong bg-surface-0 text-text-primary enabled:hover:bg-surface-2`

export const settingsButtonPrimary = `${BASE} border-primary-solid bg-primary-solid font-semibold text-white enabled:hover:bg-primary-solid-hover`

export const settingsButtonDanger = `${BASE} border-error-border bg-surface-0 text-error-text enabled:hover:bg-error-bg`

/** Quadratischer Knopf mit Symbol in Zeilen und Listen. */
export const settingsIconButton =
  'inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
