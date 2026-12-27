/**
 * Der auf Klick gestartete Modell-Download. Ausserhalb der Komponente, damit er
 * nach dem Schliessen und Öffnen des Einstellungsfensters sichtbar bleibt.
 */
import { createValueStore } from '../utils/valueStore'

export interface ModelDownloadState {
  id: string | null
  progress?: number
}

export const modelDownload = createValueStore<ModelDownloadState>({ id: null })

/** Nur für Tests. */
export function _resetModelDownloadForTests(): void {
  modelDownload.set({ id: null })
}
