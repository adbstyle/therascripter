import { app, dialog, ipcMain, shell } from 'electron'
import { execSync } from 'child_process'
import { rmSync, statSync, readdirSync } from 'fs'
import { join } from 'path'
import { release, totalmem } from 'os'
import { getDatabase, getDataDir, closeDatabase } from '../db/connection'
import { getSearchIndexService } from '../search/SearchIndexService'
import { getSearchRuntime } from '../search/searchRuntime'
import { aiConfigFile, removeFromAllAiApps } from '../ai/aiAppConfig'
import { stopAiGateway } from '../ai/aiRuntime'
import { AI_CLIENTS, MCP_SERVER_NAME } from '../../shared/ai/clients'
import { OpenInFinderSchema } from '../../shared/validation/system-schemas'
import type { AboutInfo } from '../../shared/types'

function getChipName(): string {
  try {
    return execSync('sysctl -n machdep.cpu.brand_string', {
      encoding: 'utf-8',
      timeout: 3000
    }).trim()
  } catch {
    return 'Unbekannt'
  }
}

function getMacOSVersion(): string {
  try {
    return execSync('sw_vers -productVersion', {
      encoding: 'utf-8',
      timeout: 3000
    }).trim()
  } catch {
    return `Darwin ${release()}`
  }
}

function getFileVaultStatus(): boolean | null {
  try {
    const output = execSync('fdesetup status', { encoding: 'utf-8', timeout: 3000 })
    return output.includes('FileVault is On')
  } catch {
    return null
  }
}

function getDirSizeBytes(dirPath: string): number {
  let total = 0
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name)
      if (entry.isFile()) {
        try {
          total += statSync(fullPath).size
        } catch {
          // Skip inaccessible files
        }
      } else if (entry.isDirectory()) {
        total += getDirSizeBytes(fullPath)
      }
    }
  } catch {
    // Directory may not exist
  }
  return total
}

export function registerSystemHandlers(): void {
  ipcMain.handle('system:aboutInfo', (): AboutInfo => {
    const dataDir = getDataDir()
    const modelsDir = join(dataDir, 'models')

    const sessionDirs = ['audio', 'transcripts', 'anonymized', 'diarization', 'pdf', 'extracted']
    let sessionsBytes = 0
    for (const dir of sessionDirs) {
      sessionsBytes += getDirSizeBytes(join(dataDir, dir))
    }

    // Include database size
    try {
      sessionsBytes += statSync(join(dataDir, 'data', 'therascript.db')).size
    } catch {
      // DB file may not exist in rare cases
    }

    return {
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      osVersion: getMacOSVersion(),
      chip: getChipName(),
      totalMemoryGB: Math.round(totalmem() / (1024 * 1024 * 1024)),
      fileVaultActive: getFileVaultStatus(),
      storageModelsBytes: getDirSizeBytes(modelsDir),
      storageSessionsBytes: sessionsBytes,
      dataDir
    }
  })

  ipcMain.handle('system:openInFinder', async (_event, args: unknown) => {
    const { path } = OpenInFinderSchema.parse(args)
    await shell.openPath(path)
  })

  ipcMain.handle('system:uninstall', async () => {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'TheraScript vollständig entfernen',
      message: 'Alle Daten werden unwiderruflich gelöscht:',
      detail:
        '• ML-Modelle (mehrere GB)\n' +
        '• Alle Transkriptionen und Audiodateien\n' +
        '• Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notiz in den Stammdaten, ' +
        'Zuordnung der Sprecher sowie Personen mit ihrer Rolle)\n' +
        '• Alle Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen\n' +
        '• Suchindex und letzte Suchanfragen\n' +
        '• Sperrliste\n' +
        '• Einstellungen\n\n' +
        'Die App-Datei (TheraScript.app) muss anschliessend ' +
        'manuell aus dem Applications-Ordner gelöscht werden.',
      buttons: ['Abbrechen', 'Entfernen'],
      defaultId: 0,
      cancelId: 0
    })

    if (response !== 1) return false

    try {
      // VACUUM before deleting to compact DB (cleaner removal)
      getDatabase().exec('VACUUM')
    } catch {
      // DB may already be in error state
    }

    // #260 PC 7 — keine Anfragen mehr, und keine KI-Anwendung behält den
    // Eintrag zum Hilfsprogramm
    stopAiGateway()
    const home = app.getPath('home')
    const aiErrors = removeFromAllAiApps(home).map(
      (client) =>
        `${AI_CLIENTS[client].label}: Eintrag «${MCP_SERVER_NAME}» in ${aiConfigFile(client, home)} bitte von Hand entfernen`
    )

    // Epic #192 — keine Aufbereitung für die Suche mehr auf die gelöschte DB
    getSearchIndexService()?.stop()
    void getSearchRuntime()?.worker.stop('quit')
    closeDatabase()

    const errors: string[] = []
    const dataDir = getDataDir()
    try {
      rmSync(dataDir, { recursive: true, force: true })
    } catch (error) {
      console.error('Failed to remove data directory:', error)
      errors.push(`Datenverzeichnis: ${(error as Error).message}`)
    }

    // Also remove electron-store settings
    const settingsDir = app.getPath('userData')
    try {
      rmSync(settingsDir, { recursive: true, force: true })
    } catch (error) {
      console.error('Failed to remove settings directory:', error)
      errors.push(`Einstellungen: ${(error as Error).message}`)
    }

    if (errors.length > 0 || aiErrors.length > 0) {
      const leftovers = errors.length > 0 ? '\n\nBitte manuell entfernen:\n' + dataDir : ''
      await dialog.showMessageBox({
        type: 'error',
        title: 'Deinstallation unvollständig',
        message: 'Einige Daten konnten nicht gelöscht werden:',
        detail: [...errors, ...aiErrors].join('\n') + leftovers,
        buttons: ['OK']
      })
    }

    app.quit()
    return true
  })
}
