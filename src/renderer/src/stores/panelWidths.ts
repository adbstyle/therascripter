/**
 * Breiten der ziehbaren Seitenleisten. Ein Modul-Store, weil die rechte Leiste
 * auf jeder Seite neu entsteht und alle Detailansichten dieselbe Breite haben.
 */
import { useSyncExternalStore } from 'react'
import {
  normalizePanelWidth,
  type PanelWidths,
  type ResizablePanel
} from '../../../shared/constants/panel-widths'

const SETTINGS_KEYS = { sidebar: 'sidebarWidth', sidePanel: 'sidePanelWidth' } as const

let widths: PanelWidths | null = null
const listeners = new Set<() => void>()

function read(): PanelWidths {
  if (!widths) {
    const initial = window.api?.nav?.initialPanelWidths
    widths = {
      sidebar: normalizePanelWidth('sidebar', initial?.sidebar),
      sidePanel: normalizePanelWidth('sidePanel', initial?.sidePanel)
    }
  }
  return widths
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function usePanelWidth(panel: ResizablePanel): number {
  return useSyncExternalStore(subscribe, () => read()[panel])
}

/** Nur im Speicher; dauerhaft erst mit `savePanelWidth`. */
export function setPanelWidth(panel: ResizablePanel, width: number): void {
  const next = normalizePanelWidth(panel, width)
  if (read()[panel] === next) return
  widths = { ...read(), [panel]: next }
  listeners.forEach((listener) => listener())
}

export function savePanelWidth(panel: ResizablePanel): void {
  window.api.settings.set(SETTINGS_KEYS[panel], read()[panel]).catch(() => {})
}

/** Nur für Tests: beim nächsten Lesen wieder aus `window.api`. */
export function resetPanelWidths(): void {
  widths = null
}
