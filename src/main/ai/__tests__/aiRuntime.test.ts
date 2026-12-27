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
import { AI_TOOL_TEXTS } from '../aiTools'
import { aiConfigFile } from '../aiAppConfig'
import type { Verdict } from '../judge'
import { LiteratureSearch } from '../../search/LiteratureSearch'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { addWork } from '../../search/__tests__/literatureHelpers'
import { indexLiterature } from '../../search/__tests__/literatureIndexing'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { DossierService } from '../../services/DossierService'
import { SessionSpeakerService } from '../../services/SessionSpeakerService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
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
      notifyChanged,
      flushEdits: async () => {},
      notifyEntryChanged: () => {},
      literatureSearcher: () => new LiteratureSearch({ db })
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

  function call(
    tool: string,
    args: Record<string, unknown> = {}
  ): Promise<{ text: string; isError: boolean }> {
    return new Promise((resolve, reject) => {
      const socket = createConnection(join(home, 'run', 'mcp.sock'))
      let data = ''
      socket.on('data', (chunk) => (data += chunk.toString()))
      socket.on('error', reject)
      socket.on('close', () => (data ? resolve(JSON.parse(data)) : reject(new Error('leer'))))
      socket.write(`${JSON.stringify({ v: 1, tool, args })}\n`)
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

  it('das Zugriffsprotokoll geht erst mit der Verbindung (#266 PC 2)', async () => {
    const logged = (connectionId: string): number =>
      runtime.accessLog(connectionId, null).accesses.length
    runtime.setUp('claude-code')
    const id = await connect()
    const sessions = new SessionRepository(db)
    const entry = sessions.create({ title: 'Sitzung', type: 'audio' }).id
    await call('dossiers_auflisten')
    const before = logged(id)
    expect(before).toBeGreaterThan(0)

    // Annehmen über die bestehende, Umbenennen, neue Rechte
    void call('verbindung_anfragen').catch(() => {})
    runtime.accept(await openRequest(), 'Praxis', [])
    runtime.rename(id, 'Neu')
    runtime.setRights(id, [])
    // Gelöschte Inhalte
    const notes = new NoteRepository(db)
    notes.insert('n1', 'x', [], [entry])
    notes.delete('n1')
    sessions.markDeleting(entry)
    db.prepare('DELETE FROM dossiers WHERE id = ?').run(dossier.id)
    // Einrichtung lässt sich nicht entfernen
    writeFileSync(aiConfigFile('claude-code', home), 'kaputt')
    expect(runtime.remove('claude-code', true).ok).toBe(false)
    expect(logged(id)).toBeGreaterThanOrEqual(before)

    runtime.deleteConnection(id)
    expect(logged(id)).toBe(0)
    expect(db.prepare('SELECT COUNT(*) FROM ai_accesses').pluck().get()).toBe(0)
  })

  it('mit der Einrichtung geht auch das Zugriffsprotokoll (#266 PC 2)', async () => {
    runtime.setUp('claude-code')
    await connect()
    await call('dossiers_auflisten')
    expect(runtime.remove('claude-code', true)).toEqual({ ok: true })
    expect(db.prepare('SELECT COUNT(*) FROM ai_accesses').pluck().get()).toBe(0)
  })

  it('hängt einen Eintrag über den Socket um (#264)', async () => {
    const target = new DossierService(db).create({ firstName: 'Ben', lastName: 'Muster' })
    if (!target.ok) throw new Error(target.reason)
    const sessions = new SessionRepository(db)
    const entry = sessions.create({ title: 'Sitzung', type: 'audio' }).id
    const path = join(home, 'entry.json')
    writeFileSync(path, JSON.stringify({ type: 'doc', content: [] }))
    sessions.update(entry, { status: 'review', anonymizedPath: path })
    new SessionDossierRepository(db).assign(entry, dossier.id, '2026-01-01')
    runtime.setRights(await connect(), [
      { dossierId: dossier.id, right: 'write' },
      { dossierId: target.dossier.id, right: 'write' }
    ])

    const args = { eintrag_id: entry, dossier_id: target.dossier.publicId }
    expect((await call('eintrag_zuordnen', args)).isError).toBe(false)
    const from = { eintrag_id: entry, dossier_id: dossier.publicId }
    expect((await call('zuordnung_loesen', from)).isError).toBe(false)
    const list = (dossier_id: string): Promise<{ text: string }> =>
      call('eintraege_auflisten', { dossier_id })
    expect((await list(target.dossier.publicId)).text).toContain(entry)
    expect((await list(dossier.publicId)).text).not.toContain(entry)
  })

  it('gibt über den Socket keinen Klartext heraus (Leck-Test)', async () => {
    const logs = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    )
    const connectionId = await connect()
    db.prepare(
      `UPDATE dossiers SET first_name = 'MARKvorname', last_name = 'MARKnachname',
         note = 'MARKnotiz' WHERE id = ?`
    ).run(dossier.id)
    const foreign = new DossierService(db).create({ firstName: 'MARKfremd', lastName: 'X' })
    if (!foreign.ok) throw new Error(foreign.reason)

    const chip = {
      type: 'placeholderChip',
      attrs: { entityId: 'e1', type: 'PERSON', number: 1, original: 'MARKchip' }
    }
    const content = [
      {
        type: 'paragraph',
        content: [
          { type: 'speakerLabel', attrs: { speaker: 'A', label: 'Person A' } },
          chip,
          { type: 'text', text: ' MARKchip MARKmap' }
        ]
      }
    ]
    const sessions = new SessionRepository(db)
    const assign = new SessionDossierRepository(db)
    const speakers = new SessionSpeakerService(db)
    const add = (title: string, type: 'audio' | 'pdf', body: string): string => {
      const { id } = sessions.create({ title, type })
      const path = join(home, `${id}.json`)
      writeFileSync(path, body)
      sessions.update(id, { status: 'review', anonymizedPath: path })
      assign.assign(id, foreign.dossier.id, '2026-01-01')
      assign.assign(id, dossier.id, '2026-01-02')
      return id
    }
    const id = add('MARKtitel MARKchip', 'audio', JSON.stringify({ type: 'doc', content }))
    speakers.assign({
      sessionId: id,
      dossierId: foreign.dossier.id,
      speakerKey: 'A',
      speakerKeys: ['A'],
      target: { kind: 'newPerson', role: 'MARKrolle' }
    })
    db.prepare(
      `UPDATE sessions SET summary = 'MARKmap und MARKsnapshot', title_plain = 'MARKtitelklar',
         summary_plain = 'MARKklar', error_message = 'MARKfehler', entity_map = ?,
         summary_entity_snapshot = ? WHERE id = ?`
    ).run(
      JSON.stringify({ e2: { original: 'MARKmap', placeholder: '[ORT 1]', type: 'ORT' } }),
      JSON.stringify({ '[PERSON 2]': 'MARKsnapshot' }),
      id
    )
    const pdf = add('MARKdateiname', 'pdf', JSON.stringify({ type: 'doc', content: [] }))
    const broken = add('MARKkaputt', 'audio', 'MARKinhalt {')

    const answers = [
      await call('stammdaten_lesen', { dossier_id: dossier.publicId }),
      await call('eintraege_auflisten', { dossier_id: dossier.publicId }),
      await call('eintrag_lesen', { eintrag_id: id }),
      await call('eintrag_lesen', { eintrag_id: pdf }),
      await call('eintrag_lesen', { eintrag_id: broken }),
      await call('eintrag_lesen', { eintrag_id: id, seite: 9 }),
      await call('eintraege_durchsuchen', { suchtext: 'MARKchip' }),
      await call('eintraege_durchsuchen', { suchtext: 'MARKsnapshot' }),
      await call('eintraege_durchsuchen', { suchtext: 'MARKdateiname' }),
      await call('eintraege_durchsuchen', { suchtext: 'Person' })
    ]
    const assignments = (): unknown[] =>
      db.prepare('SELECT * FROM session_dossiers ORDER BY session_id, dossier_id').all()
    const before = assignments()
    const hidden = { eintrag_id: id, dossier_id: foreign.dossier.publicId }
    const denied = [await call('eintrag_zuordnen', hidden), await call('zuordnung_loesen', hidden)]
    runtime.setRights(connectionId, [{ dossierId: dossier.id, right: 'write' }])
    // Der Eintrag liegt auch in `foreign`: das zählt nicht und wird nicht gesagt
    denied.push(await call('zuordnung_loesen', { eintrag_id: id, dossier_id: dossier.publicId }))
    expect(denied.map((answer) => answer.text)).toEqual([
      AI_TOOL_TEXTS.assignDossierNotFound,
      AI_TOOL_TEXTS.assignDossierNotFound,
      AI_TOOL_TEXTS.lastWritable
    ])
    expect(assignments()).toEqual(before)
    answers.push(...denied)

    runtime.setRights(connectionId, [{ dossierId: dossier.id, right: 'write' }])
    answers.push(await call('eintrag_aendern', { eintrag_id: id, titel: 'Neu' }))
    answers.push(await call('eintrag_aendern', { eintrag_id: id, titel: '[PERSON]' }))

    for (const none of answers.slice(6, 9)) expect(none.text).toContain('Kein Treffer.')
    expect(answers[9].text).toContain('Treffer in 1 Eintrag,')
    expect(answers[2].isError).toBe(false)
    expect(answers[2].text).toContain('[PERSON 1]')
    const everything = JSON.stringify([answers, ...logs.map((spy) => spy.mock.calls)])
    expect(everything).not.toContain('MARK')
    expect(everything).not.toContain(foreign.dossier.publicId)
  })

  it('Fachliteratur über den Socket: nur Verknüpftes, nie Dateiname oder Verborgenes (#284)', async () => {
    await connect()
    const hidden = new DossierService(db).create({ firstName: 'Ben', lastName: 'Muster' })
    if (!hidden.ok) throw new Error(hidden.reason)
    addWork(db, 'offen', ['Die Ankerwort Übung im Wortlaut.'])
    addWork(db, 'verborgen', ['MARKverborgen Ankerwort'])
    addWork(db, 'lose', ['MARKlose Ankerwort'])
    db.prepare("UPDATE literature_works SET file_name = 'MARKdatei.pdf'").run()
    await indexLiterature(db)
    const links = new LiteratureLinkRepository(db)
    links.link('offen', { kind: 'dossier', id: dossier.id })
    links.link('verborgen', { kind: 'dossier', id: hidden.dossier.id })

    const answers = [
      await call('literatur_auflisten', { dossier_id: dossier.publicId }),
      await call('literatur_lesen', { werk_id: 'offen' }),
      await call('literatur_durchsuchen', { suchtext: 'Ankerwort' })
    ]
    for (const answer of answers) {
      expect(answer.isError, answer.text).toBe(false)
      expect(answer.text).toContain('Titel offen')
      expect(answer.text).not.toMatch(/MARK|verborgen|lose|Muster/)
      expect(answer.text).not.toContain(hidden.dossier.publicId)
    }
    for (const werk_id of ['verborgen', 'lose', 'gibtesnicht']) {
      expect(await call('literatur_lesen', { werk_id })).toMatchObject({
        text: AI_TOOL_TEXTS.workNotFound,
        isError: true
      })
    }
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
