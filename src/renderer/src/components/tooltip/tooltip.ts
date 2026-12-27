/** Aussehen der Tooltip-Blase; auch der Chip im Editor nutzt es. */
export const TOOLTIP_CLASS =
  'pointer-events-none select-none whitespace-nowrap rounded-md bg-tooltip-bg px-2 py-1 text-xs text-white shadow-lg'

export interface TooltipProps {
  'data-tooltip'?: string
  'data-tooltip-keys'?: string
}

/**
 * Attribute für einen Knopf nur mit Symbol, angezeigt vom `TooltipHost`:
 * `<button aria-label="Zurück" {...tooltip('Zurück', '⌘[')}>`.
 */
export function tooltip(text: string | undefined, shortcut?: string): TooltipProps {
  return { 'data-tooltip': text, 'data-tooltip-keys': shortcut }
}
