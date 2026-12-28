export type ResizablePanel = 'sidebar' | 'sidePanel'

export interface PanelLimits {
  min: number
  default: number
  /** Ohne Angabe begrenzt nur der Platz neben dem Inhalt. */
  max?: number
}

/** Ziehbare Seitenleisten: Grenzen und Standardbreiten in Pixeln. */
export const PANEL_WIDTHS = {
  /** Seitenleiste der App (links); darunter fehlt der Platz für die Knöpfe der Titelleiste. */
  sidebar: { min: 248, default: 248, max: 420 },
  /** Rechte Seitenleiste («Übersicht») der Detailansichten. */
  sidePanel: { min: 280, default: 340 }
} as const satisfies Record<ResizablePanel, PanelLimits>

/** Obergrenze gegen unsinnige gespeicherte Werte, wo es kein festes Maximum gibt. */
export const PANEL_WIDTH_SANITY_MAX = 10_000

export type PanelWidths = Record<ResizablePanel, number>

/** Unlesbares ergibt die Standardbreite, alles andere wird gerundet und begrenzt. */
export function normalizePanelWidth(panel: ResizablePanel, value: unknown): number {
  const { min, default: fallback, max = PANEL_WIDTH_SANITY_MAX }: PanelLimits = PANEL_WIDTHS[panel]
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}
