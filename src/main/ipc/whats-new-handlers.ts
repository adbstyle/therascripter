import { app, ipcMain } from 'electron'
import { dismissWhatsNew, readWhatsNewState } from '../services/WhatsNewService'

// IPC für die Neuerungen nach einem Update (#151).
export function registerWhatsNewHandlers(startupSettled: Promise<unknown>): void {
  // Erst antworten, wenn die nativen Start-Fragen erledigt sind (#151 AK 3)
  ipcMain.handle('whatsNew:state', async () => {
    await startupSettled
    return readWhatsNewState(app.getVersion())
  })
  ipcMain.handle('whatsNew:dismiss', () => dismissWhatsNew(app.getVersion()))
}
