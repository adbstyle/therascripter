import { ipcMain } from 'electron'
import { getAppUpdateService } from '../services/app-update-deps'
import { runAsrDefaultSwitch, startModelProvisioners } from '../services/model-provisioners'
import { statfsSync } from 'fs'
import { getDataDir } from '../db/connection'
import { MINIMUM_DISK_SPACE_BYTES } from '../../shared/constants/disk-space'
import {
  checkModelsExist,
  getModelsToLoad,
  getOverallModelSize,
  startModelDownload
} from '../services/ModelDownloadService'

export function registerModelDownloadHandlers(): void {
  ipcMain.handle('modelDownload:status', () => {
    return {
      modelsReady: checkModelsExist(),
      // Nur Modelle, die tatsächlich auf First-Launch geladen werden (Pflicht + aktives ASR + aktives Diar),
      // nicht den ganzen Katalog. Sonst zeigt der FirstLaunchScreen ✓-Häkchen für alle positions
      // vor dem aktuellen Download-Index, egal ob die Modelle tatsächlich installiert sind.
      models: getModelsToLoad().map((m) => ({
        id: m.id,
        label: m.label,
        sizeBytes: m.sizeBytes
      }))
    }
  })

  ipcMain.handle('modelDownload:checkDiskSpace', () => {
    try {
      const stats = statfsSync(getDataDir())
      const availableBytes = stats.bavail * stats.bsize
      const requiredBytes = getOverallModelSize()
      return {
        sufficient: availableBytes >= MINIMUM_DISK_SPACE_BYTES,
        availableBytes,
        requiredBytes
      }
    } catch {
      return { sufficient: true, availableBytes: 0, requiredBytes: 0 }
    }
  })

  ipcMain.handle('modelDownload:start', async () => {
    await startModelDownload()
    // Vor abgeschlossener Ersteinrichtung stellt das Update nichts bereit (#167)
    getAppUpdateService()?.handleModelsChanged()
    // Hat nur ein nachladbares Modell gefehlt, übernimmt jetzt der
    // Hintergrund-Download (vorher hielt er sich zurück — nie doppelt neben der
    // Ersteinrichtung)
    startModelProvisioners()
    // Eine Neuinstallation steht schon auf der aktuellen Generation; das
    // ist für Bestandsnutzer, deren Ersteinrichtung das Modell mitbrachte
    runAsrDefaultSwitch()
  })
}
