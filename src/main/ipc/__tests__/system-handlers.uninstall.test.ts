import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// #209 PC 3: Beim vollständigen Entfernen von Therascript verschwinden die
// letzten Suchanfragen mit der Datenbank — ohne echte Deinstallation geprüft:
// der Handler läuft gegen ein Datenverzeichnis in einem Temp-Ordner.

const env = vi.hoisted(() => ({ home: '', userData: '' }))
const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())
const dialogMock = vi.hoisted(() => ({ showMessageBox: vi.fn() }))
const quit = vi.hoisted(() => vi.fn())
const indexStop = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, fn)
  },
  app: {
    getPath: (name: string) => (name === 'userData' ? env.userData : env.home),
    getVersion: () => '0.0.0',
    quit
  },
  dialog: dialogMock,
  shell: { openPath: vi.fn() }
}))
vi.mock('../../search/SearchIndexService', () => ({
  getSearchIndexService: () => ({ stop: indexStop })
}))
vi.mock('../../search/searchRuntime', () => ({ getSearchRuntime: () => null }))
const literatureStop = vi.hoisted(() => vi.fn())
vi.mock('../../literature/literatureRuntime', () => ({
  getLiteratureRuntime: () => ({ stop: literatureStop })
}))
const stopAiGateway = vi.hoisted(() => vi.fn())
vi.mock('../../ai/aiRuntime', () => ({ stopAiGateway }))

import { registerSystemHandlers } from '../system-handlers'
import { closeDatabase, getDataDir, initDatabase, isDatabaseOpen } from '../../db/connection'
import { SearchRecentRepository } from '../../db/repositories/SearchRecentRepository'

describe('system:uninstall — Suchdaten (#209 PC 3)', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'therascript-uninstall-'))
    env.home = join(root, 'home')
    env.userData = join(root, 'userData')
    handlers.clear()
    vi.clearAllMocks()
    registerSystemHandlers()
  })

  afterEach(() => {
    closeDatabase()
    rmSync(root, { recursive: true, force: true })
  })

  it('löscht die Datenbank samt letzten Suchanfragen und stoppt die Aufbereitung', async () => {
    const db = initDatabase()
    new SearchRecentRepository(db).remember('Hofer Prüfungsangst')
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM search_recent_queries').get() as { n: number }).n
    ).toBe(1)
    const dataDir = getDataDir()
    expect(readdirSync(join(dataDir, 'data'))).toContain('therascript.db')
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 })

    const result = await handlers.get('system:uninstall')!({})

    expect(result).toBe(true)
    expect(indexStop).toHaveBeenCalled()
    expect(isDatabaseOpen()).toBe(false)
    // Datenbank, WAL und SHM liegen im Datenverzeichnis — es ist ganz weg
    expect(existsSync(dataDir)).toBe(false)
    expect(quit).toHaveBeenCalled()
  })

  it('waits for import and processing to stop before the database closes (#278)', async () => {
    initDatabase()
    const seen: boolean[] = []
    literatureStop.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      seen.push(isDatabaseOpen(), existsSync(getDataDir()))
    })
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 })

    await handlers.get('system:uninstall')!({})

    expect(seen).toEqual([true, true])
    expect(isDatabaseOpen()).toBe(false)
  })

  it('nennt im Bestätigungsdialog Patientendossiers, Suchindex und letzte Suchanfragen (#204 AK 18)', async () => {
    dialogMock.showMessageBox.mockResolvedValue({ response: 0 })
    const result = await handlers.get('system:uninstall')!({})
    expect(result).toBe(false)
    const options = dialogMock.showMessageBox.mock.calls[0][0] as { detail: string }
    expect(options.detail).toContain(
      'Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notiz in den Stammdaten, Zuordnung der Sprecher sowie Personen mit ihrer Rolle)'
    )
    expect(options.detail).toContain('Suchindex und letzte Suchanfragen')
    expect(options.detail).toContain('Fachliteratur (Originaldateien und Text)')
    expect(options.detail).toContain(
      'Alle Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen'
    )
    expect(stopAiGateway).not.toHaveBeenCalled()
  })

  it('entfernt die Einrichtung aus allen KI-Anwendungen (#260 PC 7)', async () => {
    const desktopDir = join(env.home, 'Library', 'Application Support', 'Claude')
    mkdirSync(desktopDir, { recursive: true })
    const desktop = join(desktopDir, 'claude_desktop_config.json')
    const code = join(env.home, '.claude.json')
    const config = JSON.stringify({ x: 1, mcpServers: { therascript: { command: '/a' }, b: {} } })
    writeFileSync(desktop, config)
    writeFileSync(code, config)
    initDatabase()
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 })

    await handlers.get('system:uninstall')!({})

    expect(stopAiGateway).toHaveBeenCalled()
    for (const file of [desktop, code]) {
      expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({ x: 1, mcpServers: { b: {} } })
    }
    expect(dialogMock.showMessageBox).toHaveBeenCalledTimes(1)
  })

  it('nennt eine KI-Anwendung, aus der die Einrichtung nicht entfernt werden konnte', async () => {
    mkdirSync(env.home, { recursive: true })
    const code = join(env.home, '.claude.json')
    writeFileSync(code, 'kaputt')
    initDatabase()
    dialogMock.showMessageBox.mockResolvedValue({ response: 1 })

    await handlers.get('system:uninstall')!({})

    expect(readFileSync(code, 'utf-8')).toBe('kaputt')
    const failure = dialogMock.showMessageBox.mock.calls[1][0] as { detail: string }
    expect(failure.detail).toBe(
      `Claude Code: Eintrag «therascript» in ${code} bitte von Hand entfernen`
    )
    // Die Daten sind trotzdem weg
    expect(existsSync(getDataDir())).toBe(false)
  })
})
