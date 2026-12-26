import { app, ipcMain } from 'electron'
import { dismissWhatsNew, readWhatsNewState } from '../services/WhatsNewService'

// IPC für die Neuerungen nach einem Update (#151).
export function registerWhatsNewHandlers(): void {
  ipcMain.handle('whatsNew:state', () => readWhatsNewState(app.getVersion()))
  ipcMain.handle('whatsNew:dismiss', () => dismissWhatsNew(app.getVersion()))
}
