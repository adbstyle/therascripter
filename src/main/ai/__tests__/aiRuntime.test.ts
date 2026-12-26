// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { createConnection } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'

const electron = vi.hoisted(() => ({
  app: { isPackaged: false, getPath: (): string => '/nirgends', getAppPath: (): string => '/app' }
}))
vi.mock('electron', () => ({ ...electron, BrowserWindow: { getAllWindows: () => [] } }))
vi.mock('../../services/ModelDownloadService', () => ({ checkModelsExist: () => true }))

import { AiRuntime, isInApplicationsFolder, type AiRuntimeDeps } from '../aiRuntime'
import { aiConfigFile } from '../aiAppConfig'
import type { Verdict } from '../judge'
import { DossierService } from '../../services/DossierService'
import { applyTestSchema } from '../../db/__tests__/test-utils'

const HELPER = '/Applications/Therascript.app/Contents/Resources/mcp/therascript-mcp'

describe('AiRuntime', () => {
  let home: string
  let db: Database.Database
  let runtime: AiRuntime
  let verdict: Verdict
  let canSetUp: boolean
  const showWindow = vi.fn()
  const notifyChanged = vi.fn()
  let dossier: { id: string; publicId: string }

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    home = mkdtempSync(join(tmpdir(), 'ai-rt-'))
    mkdirSync(join(home, '.claude'))
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    const created = new DossierService(db).create({ firstName: 'Anna', lastName: 'Meier' })
    if (!created.ok) throw new Error(created.reason)
    dossier = created.dossier
    verdict = { kind: 'client', client: 'claude-code' }
    canSetUp = true
    const deps: AiRuntimeDeps = {
      db,
      socketPath: join(home, 'run', 'mcp.sock'),
      home,
      helperPath: HELPER,
      canSetUp: () => canSetUp,
      setupComplete: () => true,
      judgeCaller: async () => verdict,
      showWindow,
      notifyChanged
    }
    runtime = new AiRuntime(deps)
    expect(await runtime.start()).toBe(true)
  })

  afterEach(() => {
    runtime.stop()
    db.close()
    rmSync(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function call(tool: string): Promise<{ text: string; isError: boolean }> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(join(home, 'run', 'mcp.sock'))
      let data = ''
      socket.on('data', (chunk) => (data += chunk.toString()))
      socket.on('error', reject)
      socket.on('close', () => (data ? resolve(JSON.parse(data)) : reject(new Error('leer'))))
      socket.write(`${JSON.stringify({ v: 1, tool, args: {} })}\n`)
    })
  }

  const openRequest = async (): Promise<string> => {
    await vi.waitFor(() => expect(runtime.overview().requests).toHaveLength(1))
    return runtime.overview().requests[0].id
  }

  it('Anfrage über den Socket, Annehmen, Antwort; nur die neue Anfrage holt das Fenster', async () => {
    const answer = call('dossiers_auflisten')
    const requestId = await openRequest()
    expect(showWindow).toHaveBeenCalledTimes(1)
    expect(notifyChanged).toHaveBeenCalledTimes(1)
    expect(runtime.overview().requests[0]).toMatchObject({
      client: 'claude-code',
      existing: null,
      suggestedName: 'Claude Code'
    })

    const result = runtime.accept(requestId, 'Praxis', [{ dossierId: dossier.id, right: 'read' }])
    expect(result).toMatchObject({ ok: true, connection: { name: 'Praxis' } })
    expect((await answer).text).toContain(dossier.publicId)
    expect(notifyChanged).toHaveBeenCalledTimes(2)
    expect(runtime.overview().requests).toEqual([])
    expect(runtime.overview().connections.map((c) => c.name)).toEqual(['Praxis'])

    await call('dossiers_auflisten')
    expect(showWindow).toHaveBeenCalledTimes(1)
  })

  it('nennt bei erneuter Anfrage die bestehende Verbindung (AK 2)', async () => {
    void call('verbindung_anfragen').catch(() => {})
    runtime.accept(await openRequest(), 'Praxis', [])
    void call('verbindung_anfragen').catch(() => {})
    await openRequest()
    expect(runtime.overview().requests[0]).toMatchObject({
      existing: { name: 'Praxis' },
      suggestedName: 'Praxis'
    })
  })

  it('Annehmen: belegter Name lässt die Anfrage offen, fremde ID ist «gone»', async () => {
    expect(runtime.accept('nix', 'A', [])).toEqual({ ok: false, reason: 'request-gone' })
    void call('verbindung_anfragen').catch(() => {})
    runtime.accept(await openRequest(), 'Praxis', [])
    verdict = { kind: 'client', client: 'claude-desktop' }
    const answer = call('verbindung_anfragen')
    const requestId = await openRequest()
    expect(runtime.accept(requestId, 'praxis', [])).toEqual({ ok: false, reason: 'name-taken' })
    expect(runtime.overview().requests.map((r) => r.id)).toEqual([requestId])
    runtime.decline(requestId)
    expect((await answer).isError).toBe(true)
    expect(runtime.overview().connections).toHaveLength(1)
    expect(runtime.accept(requestId, 'Zweite', [])).toEqual({ ok: false, reason: 'request-gone' })
  })

  it('richtet ein, verlangt beim Entfernen die Bestätigung und löscht die Verbindung', async () => {
    expect(runtime.setUp('claude-code')).toEqual({ ok: true })
    expect(runtime.overview().apps).toEqual([
      { client: 'claude-desktop', state: 'absent' },
      { client: 'claude-code', state: 'set-up' }
    ])
    void call('verbindung_anfragen').catch(() => {})
    runtime.accept(await openRequest(), 'Praxis', [])

    expect(runtime.remove('claude-code', false)).toEqual({ ok: false, reason: 'has-connection' })
    expect(runtime.overview().apps[1].state).toBe('set-up')

    expect(runtime.remove('claude-code', true)).toEqual({ ok: true })
    expect(runtime.overview().connections).toEqual([])
    expect(runtime.overview().apps[1].state).toBe('not-set-up')
  })

  it('entfernt ohne Verbindung ohne Bestätigung und verwirft die offene Anfrage', async () => {
    runtime.setUp('claude-code')
    const answer = call('dossiers_auflisten')
    await openRequest()
    expect(runtime.remove('claude-code', false)).toEqual({ ok: true })
    expect((await answer).isError).toBe(true)
    expect(runtime.overview().requests).toEqual([])
  })

  it('behält die Verbindung, wenn der Eintrag nicht entfernt werden kann', async () => {
    void call('verbindung_anfragen').catch(() => {})
    runtime.accept(await openRequest(), 'Praxis', [])
    writeFileSync(aiConfigFile('claude-code', home), 'kaputt')
    expect(runtime.remove('claude-code', true)).toEqual({ ok: false, reason: 'unreadable' })
    expect(runtime.overview().connections).toHaveLength(1)
    expect(readFileSync(aiConfigFile('claude-code', home), 'utf-8')).toBe('kaputt')
  })

  it('richtet nur aus dem Programme-Ordner ein (AK 14)', () => {
    canSetUp = false
    expect(runtime.setUp('claude-code')).toEqual({ ok: false, reason: 'not-in-applications' })
    expect(runtime.overview().canSetUp).toBe(false)
    expect(runtime.overview().apps[1].state).toBe('not-set-up')
  })

  const connect = async (): Promise<string> => {
    void call('verbindung_anfragen').catch(() => {})
    const result = runtime.accept(await openRequest(), 'Praxis', [
      { dossierId: dossier.id, right: 'read' }
    ])
    if (!result.ok) throw new Error(result.reason)
    return result.connection.id
  }

  it('ein entzogenes Recht gilt beim nächsten Zugriff (#240 PC 1)', async () => {
    const id = await connect()
    expect((await call('dossiers_auflisten')).text).toContain(dossier.publicId)
    notifyChanged.mockClear()
    expect(runtime.setRights(id, []).ok).toBe(true)
    expect((await call('dossiers_auflisten')).text).not.toContain(dossier.publicId)
    expect(runtime.rename(id, 'Neu').ok).toBe(true)
    expect(notifyChanged).toHaveBeenCalledTimes(2)
  })

  it('nach dem Löschen öffnet der nächste Zugriff eine Anfrage (#240 PC 1)', async () => {
    runtime.setUp('claude-code')
    const id = await connect()
    runtime.deleteConnection(id)
    expect(runtime.overview().connections).toEqual([])
    expect(runtime.overview().apps[1].state).toBe('set-up')
    void call('dossiers_auflisten').catch(() => {})
    await openRequest()
  })

  it('löscht auch bei kaputter Einstellungsdatei und verwirft die offene Anfrage', async () => {
    const id = await connect()
    writeFileSync(aiConfigFile('claude-code', home), 'kaputt')
    const answer = call('verbindung_anfragen')
    await openRequest()
    runtime.deleteConnection(id)
    expect((await answer).isError).toBe(true)
    expect(runtime.overview()).toMatchObject({ connections: [], requests: [] })
    expect(readFileSync(aiConfigFile('claude-code', home), 'utf-8')).toBe('kaputt')
  })

  it('eine unbekannte ID löscht nichts', async () => {
    await connect()
    expect(() => runtime.deleteConnection('weg')).not.toThrow()
    expect(runtime.overview().connections).toHaveLength(1)
  })

  it('stop verwirft Anfragen und beantwortet nichts mehr', async () => {
    const answer = call('verbindung_anfragen')
    const failed = expect(answer).rejects.toThrow()
    await openRequest()
    runtime.stop()
    await failed
    expect(runtime.overview().requests).toEqual([])
    await expect(call('dossiers_auflisten')).rejects.toThrow()
  })
})

describe('isInApplicationsFolder', () => {
  const resources = (bundle: string): string => `${bundle}/Contents/Resources`

  it.each([
    '/Applications/Therascript.app',
    '/Applications/Praxis/Therascript.app',
    '/Users/anna/Applications/Therascript.app'
  ])('ja: %s', (bundle) => {
    expect(isInApplicationsFolder(resources(bundle), '/Users/anna')).toBe(true)
  })

  it.each([
    '/Users/anna/Downloads/Therascript.app',
    '/Volumes/Therascript 1.0/Therascript.app',
    '/private/var/folders/x/AppTranslocation/y/d/Therascript.app',
    '/ApplicationsAlt/Therascript.app',
    '/Users/ben/Applications/Therascript.app',
    '/Applications/../tmp/Therascript.app'
  ])('nein: %s', (bundle) => {
    expect(isInApplicationsFolder(resources(bundle), '/Users/anna')).toBe(false)
  })
})
