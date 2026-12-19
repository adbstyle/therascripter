import { ipcMain } from 'electron'
import { sendToRenderer } from '../utils/ipc-helpers'
import type { SearchModelState } from '../../shared/types/Search'

/** Neue Hinweise während das Fenster offen ist (Umstellung des ASR-Standards). */
export function notifyReconcileEventsChanged(): void {
  sendToRenderer('modelReconcile:changed')
}

/**
 * Installierte Modelle oder aktive Auswahl haben sich im Hintergrund geändert
 * (Nachlader fertig, Umstellung des ASR-Standards): Einstellungen → Modelle
 * lädt die Listen neu.
 */
export function notifyModelCatalogChanged(): void {
  sendToRenderer('modelCatalog:changed')
}

/**
 * Zustand eines Nachladers (`backgroundDownload`, z. B. Cohere Transcribe 2)
 * hat sich geändert — die Karte in Einstellungen → Modelle zeigt Fortschritt
 * und Wartegrund, ohne die Listen neu zu laden.
 */
export function notifyBackgroundModelState(id: string, state: SearchModelState): void {
  sendToRenderer('modelCatalog:backgroundState', { id, state })
}
import {
  dismissReconcileEvents,
  getReconcileEvents,
  markReconcileEventsSeen
} from '../services/ModelDownloadService'

/**
 * Renderer-facing IPC for the reconciler's pending events. The reconciler
 * itself runs at bootstrap (see `reconcileActiveModels` in
 * ModelDownloadService); these handlers expose its persisted output to the
 * sidebar dot and the Settings → Modelle banner.
 *
 * Lifecycle exposed to the renderer:
 *   getReconcileEvents()     → read all events (pending + seen)
 *   markReconcileEventsSeen()→ called when Settings → Modelle mounts; the
 *                              dot disappears, banner stays.
 *   dismissReconcileEvents() → called when the user clicks "Verstanden";
 *                              all events are deleted from the store.
 */
export function registerModelReconcileHandlers(): void {
  ipcMain.handle('modelReconcile:getEvents', () => getReconcileEvents())
  ipcMain.handle('modelReconcile:markSeen', () => markReconcileEventsSeen())
  ipcMain.handle('modelReconcile:dismiss', () => {
    dismissReconcileEvents()
  })
}
