// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

const failWrite = vi.hoisted(() => ({ on: false }))
vi.mock('../../utils/file-ops', async (original) => {
  const actual = await original<typeof import('../../utils/file-ops')>()
  return {
    ...actual,
    writeFileAtomic: (path: string, content: string): void => {
      if (failWrite.on) throw new Error('voll')
      actual.writeFileAtomic(path, content)
    }
  }
})

import { AiConnectionService } from '../AiConnectionService'
import { AiReadService } from '../AiReadService'
import { AiWriteService, type AiEntryChange, type RecordChange } from '../AiWriteService'
import { DossierService } from '../../services/DossierService'
import { onExportOutdated, setChangeEventSenderForTests } from '../../services/ChangeEvents'
import { SessionSpeakerService } from '../../services/SessionSpeakerService'
import { BlocklistRepository } from '../../db/repositories/BlocklistRepository'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import type { SessionStatus, SessionType } from '../../../shared/types'

const CONTENT = [
  {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Heute war ' },
      {
        type: 'placeholderChip',
        attrs: { entityId: 'e1', type: 'PERSON', number: 1, original: 'Anna' }
      },
      { type: 'text', text: ' traurig.' }
    ]
  }
]
const ENTITY_MAP = {
  e1: { original: 'Anna', placeholder: '[PERSON 1]', type: 'PERSON', source: 'ner' }
} as const

describe('AiWriteService', () => {
  let db: Database.Database
  let dir: string
  let sessions: SessionRepository
  let reader: AiReadService
  let service: AiWriteService
  let connectionId: string
  let onSaved: ReturnType<typeof vi.fn<(sessionId: string) => void>>
  let outdated: ReturnType<typeof vi.fn>
  let unsubscribe: () => void
  let count: number
  let undo: ReturnType<typeof vi.fn<() => void>>
  let record: ReturnType<typeof vi.fn<RecordChange>>
  type Key = 'write' | 'write2' | 'read' | 'foreign'
  const dossiers: Record<Key, string> = { write: '', write2: '', read: '', foreign: '' }
  const publicIds: Record<Key, string> = { write: '', write2: '', read: '', foreign: '' }

  beforeEach(() => {
    failWrite.on = false
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dir = mkdtempSync(join(tmpdir(), 'ai-write-'))
    sessions = new SessionRepository(db)
    reader = new AiReadService(db)
    onSaved = vi.fn()
    undo = vi.fn<() => void>()
    record = vi.fn<RecordChange>(() => undo)
    service = new AiWriteService(db, reader, onSaved)
    outdated = vi.fn()
    unsubscribe = onExportOutdated(outdated)
    count = 0
    for (const key of ['write', 'write2', 'read', 'foreign'] as const) {
      const created = new DossierService(db).create({ firstName: key, lastName: 'Nachname' })
      if (!created.ok) throw new Error(created.reason)
      dossiers[key] = created.dossier.id
      publicIds[key] = created.dossier.publicId
    }
    const accepted = new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
      { dossierId: dossiers.write, right: 'write' },
      { dossierId: dossiers.write2, right: 'write' },
      { dossierId: dossiers.read, right: 'read' }
    ])
    if (!accepted.ok) throw new Error(accepted.reason)
    connectionId = accepted.connection.id
  })

  afterEach(() => {
    unsubscribe()
    db.close()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function addEntry(
    options: {
      to?: string[]
      type?: SessionType
      status?: SessionStatus
      title?: string
      summary?: string | null
    } = {}
  ): { id: string; path: string } {
    const session = sessions.create({
      title: options.title ?? 'Gespräch mit Anna',
      type: options.type ?? 'audio'
    })
    const path = join(dir, `${++count}.json`)
    writeFileSync(path, JSON.stringify({ type: 'doc', content: CONTENT }))
    sessions.update(session.id, {
      status: options.status ?? 'review',
      anonymizedPath: path,
      summary: options.summary === undefined ? 'Anna war da.' : options.summary,
      entityMap: ENTITY_MAP,
      wordCount: 4
    })
    for (const dossierId of options.to ?? [dossiers.write]) {
      new SessionDossierRepository(db).assign(session.id, dossierId, new Date().toISOString())
    }
    return { id: session.id, path }
  }

  const change = (id: string, input: AiEntryChange): ReturnType<AiWriteService['change']> =>
    service.change(connectionId, id, input, record)
  const row = (id: string): Record<string, unknown> =>
    db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Record<string, unknown>
  const snapshot = (id: string, path: string): string =>
    JSON.stringify(row(id)) + readFileSync(path, 'utf-8')

  it('Schreibrecht in einem von zwei Dossiers genügt', () => {
    const { id } = addEntry({ to: [dossiers.read, dossiers.write] })
    expect(change(id, { titel: 'Neu' })).toMatchObject({ ok: true, title: true })
  })

  it.each([
    ['nur Leserecht', { to: ['read'] }, 'read-only'],
    ['fremd', { to: ['foreign'] }, 'not-found'],
    ['in Verarbeitung', { status: 'processing' }, 'not-found']
  ] as const)('%s', (_name, options, reason) => {
    const to = 'to' in options ? options.to.map((key) => dossiers[key]) : undefined
    const status = 'status' in options ? options.status : undefined
    const { id, path } = addEntry({ to, status })
    const before = snapshot(id, path)
    expect(change(id, { titel: 'Neu' })).toEqual({ ok: false, reason })
    expect(snapshot(id, path)).toBe(before)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('unlesbar und gelöscht', () => {
    const { id, path } = addEntry()
    writeFileSync(path, 'kaputt')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(change(id, { titel: 'Neu' })).toEqual({ ok: false, reason: 'unreadable' })
    sessions.markDeleting(id)
    expect(change(id, { titel: 'Neu' })).toEqual({ ok: false, reason: 'not-found' })
  })

  it('die Zusammenfassung behält den Wortlaut, der neue Titel seine Platzhalter', () => {
    const { id } = addEntry()
    expect(
      change(id, {
        titel: 'Zweites  Gespräch\nmit [PERSON 1]',
        zusammenfassung: '[PERSON 1] kam.\r\nMehr nicht.'
      })
    ).toEqual({ ok: true, title: true, summary: true, corrections: 0 })
    expect(row(id)).toMatchObject({
      title: 'Zweites Gespräch mit [PERSON 1]',
      title_plain: 'Zweites Gespräch mit Anna',
      summary: 'Anna kam.\nMehr nicht.',
      summary_model_id: null
    })
    expect(outdated).toHaveBeenCalledWith('sessionIds', [id])
    expect(onSaved).toHaveBeenCalledWith(id)
  })

  it('PC 4: verschiedene Personen hinter [PERSON] werden nie vertauscht', () => {
    for (const term of ['Berta', 'Carla']) new BlocklistRepository(db).create(term, 'PERSON')
    const { id, path } = addEntry({ summary: 'Carla schlägt Berta.' })
    const before = snapshot(id, path)
    expect(change(id, { zusammenfassung: '[PERSON] wird von [PERSON] geschlagen.' })).toEqual({
      ok: false,
      reason: 'placeholder'
    })
    expect(snapshot(id, path)).toBe(before)
  })

  it('PC 1: ein Platzhalter, der noch nicht im Feld stand, ist im Klartext aufgelöst', () => {
    const { id } = addEntry({ title: 'Sitzung', summary: null })
    change(id, { titel: 'Über [PERSON 1]', zusammenfassung: '[PERSON 1] und [PERSON 7]' })
    expect(row(id)).toMatchObject({
      title: 'Über [PERSON 1]',
      title_plain: 'Über Anna',
      summary_plain: 'Anna und [PERSON 7]'
    })
  })

  it('der Name aus dem Snapshot bleibt nach dem Umschreiben geschwärzt', () => {
    const { id } = addEntry()
    sessions.update(id, { titleEntitySnapshot: { '[PERSON 5]': 'Carla' } })
    change(id, { titel: 'Ohne Namen' })
    expect(JSON.parse(row(id).title_entity_snapshot as string)).toEqual({ '[PERSON 5]': 'Carla' })
  })

  it('ein angeklebtes Zeichen am Platzhalter wird abgelehnt', () => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    expect(change(id, { zusammenfassung: 'x[PERSON 1]' })).toEqual({
      ok: false,
      reason: 'protected',
      index: null
    })
    expect(snapshot(id, path)).toBe(before)
  })

  it('ein neuer Titel übernimmt nichts aus dem alten, auch nicht dessen Bedeutung', () => {
    const { id } = addEntry({ title: 'Über [PERSON 1]' })
    sessions.update(id, { titleEntitySnapshot: { '[PERSON 1]': 'Carla' } })
    expect(change(id, { titel: 'Mit [PERSON 1]' })).toMatchObject({ ok: true, title: true })
    expect(row(id)).toMatchObject({ title: 'Mit [PERSON 1]', title_plain: 'Mit Anna' })
  })

  it('ein Titel mit Platzhalter ohne Nummer wird abgelehnt, auch bei nur einem Wortlaut', () => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    expect(change(id, { titel: 'Mit [PERSON]' })).toEqual({ ok: false, reason: 'placeholder' })
    expect(snapshot(id, path)).toBe(before)
  })

  it('derselbe Titel wie gespeichert antwortet wie jeder andere', () => {
    const { id } = addEntry({ type: 'pdf', title: 'Austrittsbericht' })
    expect(change(id, { titel: 'Austrittsbericht' })).toMatchObject({ ok: true, title: true })
  })

  it.each([
    [{ titel: '  ' }, 'title-empty'],
    [{ zusammenfassung: '' }, 'summary-empty'],
    [{ titel: 'x'.repeat(121) }, 'title-too-long'],
    [{ titel: `${'x'.repeat(120)} [PERSON 1]` }, 'title-too-long'],
    [{ zusammenfassung: 'x'.repeat(2001) }, 'summary-too-long'],
    [{ titel: '[ORT]' }, 'placeholder']
  ])('lehnt %j ab, ohne etwas zu schreiben', (input, reason) => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    expect(change(id, { ...input })).toEqual({ ok: false, reason })
    expect(snapshot(id, path)).toBe(before)
    expect(outdated).not.toHaveBeenCalled()
  })

  it('die Länge zählt wie geschickt, nicht mit dem Wortlaut dahinter', () => {
    const { id } = addEntry()
    expect(change(id, { zusammenfassung: `[PERSON 1] ${'x'.repeat(1989)}` })).toMatchObject({
      ok: true,
      summary: true
    })
    expect(row(id).summary).toBe(`Anna ${'x'.repeat(1989)}`)
  })

  it('ein erratener Wortlaut antwortet wie jeder andere Text', () => {
    const { id } = addEntry()
    expect(change(id, { titel: 'Gespräch mit Anna' })).toMatchObject({ ok: true, title: true })
    expect(change(id, { zusammenfassung: 'Anna war da.' })).toMatchObject({ summary: true })
  })

  it('Transkript: Datei, Wortzahl und search_rev; entity_map bleibt', () => {
    const { id, path } = addEntry()
    const before = row(id)
    expect(change(id, { korrekturen: [{ alt: 'traurig', neu: 'sehr froh' }] })).toEqual({
      ok: true,
      title: false,
      summary: false,
      corrections: 1
    })
    expect(JSON.parse(readFileSync(path, 'utf-8')).content[0].content[2].text).toBe(' sehr froh.')
    const after = row(id)
    expect(after.word_count).toBe(5)
    expect(after.search_rev).toBeGreaterThan(before.search_rev as number)
    expect(JSON.parse(after.entity_map as string)).toEqual(ENTITY_MAP)
    expect(outdated).toHaveBeenCalledWith('sessionIds', [id])
  })

  it('nur der Titel: die kopierte Datei bleibt', () => {
    const { id } = addEntry()
    change(id, { titel: 'Neu' })
    expect(outdated).not.toHaveBeenCalled()
  })

  it('eine abgelehnte Korrektur verwirft auch den Titel', () => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    expect(change(id, { titel: 'Neu', korrekturen: [{ alt: 'fehlt', neu: 'x' }] })).toEqual({
      ok: false,
      reason: 'text-not-found',
      index: 0
    })
    expect(snapshot(id, path)).toBe(before)
  })

  it('solange die Zusammenfassung entsteht, sind nur Titel und Zusammenfassung gesperrt', () => {
    const { id } = addEntry()
    db.prepare(
      `INSERT INTO task_queue (id, session_id, type, status, created_at)
       VALUES ('t', ?, 'summarization', 'pending', ?)`
    ).run(id, new Date().toISOString())
    expect(change(id, { titel: 'Neu' })).toEqual({ ok: false, reason: 'summarizing' })
    expect(change(id, { korrekturen: [{ alt: 'traurig', neu: 'froh' }] })).toMatchObject({
      ok: true
    })
  })

  it('Dateifehler rollt die Datenbank zurück', () => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    failWrite.on = true
    expect(change(id, { titel: 'Neu', korrekturen: [{ alt: 'traurig', neu: 'froh' }] })).toEqual({
      ok: false,
      reason: 'failed'
    })
    expect(snapshot(id, path)).toBe(before)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('Fehler beim Commit stellt die Datei wieder her', () => {
    const { id, path } = addEntry()
    const before = snapshot(id, path)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const transaction = db.transaction.bind(db)
    vi.spyOn(db, 'transaction').mockImplementation(((fn: () => void) =>
      transaction(() => {
        fn()
        throw new Error('commit')
      })) as typeof db.transaction)
    expect(change(id, { korrekturen: [{ alt: 'traurig', neu: 'froh' }] })).toEqual({
      ok: false,
      reason: 'failed'
    })
    expect(snapshot(id, path)).toBe(before)
  })

  describe('record (#266)', () => {
    it('läuft vor der Änderung', () => {
      const { id, path } = addEntry()
      const before = snapshot(id, path)
      record.mockImplementation(() => {
        expect(snapshot(id, path)).toBe(before)
        return undo
      })
      expect(change(id, { titel: 'Neu' })).toMatchObject({ ok: true })
      expect(record).toHaveBeenCalledWith({ entries: [id] })
      expect(undo).not.toHaveBeenCalled()
    })

    it('läuft nicht bei unverändert oder Ablehnung', () => {
      const { id } = addEntry()
      const readOnly = addEntry({ to: [dossiers.read] })
      expect(change(id, { zusammenfassung: '[PERSON 1] war da.' })).toMatchObject({ ok: true })
      record.mockClear()
      expect(change(id, { zusammenfassung: '[PERSON 1] war da.' })).toMatchObject({ ok: true })
      expect(change(readOnly.id, { titel: 'Neu' })).toMatchObject({ ok: false })
      expect(record).not.toHaveBeenCalled()
    })

    it('wirft record, ist nichts geschrieben', () => {
      const { id, path } = addEntry()
      const before = snapshot(id, path)
      record.mockImplementation(() => {
        throw new Error('voll')
      })
      expect(() => change(id, { titel: 'Neu' })).toThrow('voll')
      expect(snapshot(id, path)).toBe(before)
    })

    it('undo bei «failed»', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { id } = addEntry()
      failWrite.on = true
      const korrekturen = [{ alt: 'traurig', neu: 'froh' }]
      expect(change(id, { korrekturen })).toEqual({ ok: false, reason: 'failed' })
      expect(undo).toHaveBeenCalledTimes(1)
    })

    it('kein undo bei «uncertain»', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { id } = addEntry()
      // Die Datei wird ersetzt, der COMMIT und das Zurückschreiben scheitern
      vi.spyOn(db, 'transaction').mockImplementation(((run: () => void) => () => {
        run()
        failWrite.on = true
        throw new Error('COMMIT')
      }) as unknown as typeof db.transaction)
      const korrekturen = [{ alt: 'traurig', neu: 'froh' }]
      expect(change(id, { korrekturen })).toEqual({ ok: false, reason: 'uncertain' })
      expect(undo).not.toHaveBeenCalled()
    })

    it('eine Ausnahme der Zuordnung nimmt die Zeile nicht zurück', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { id } = addEntry()
      vi.spyOn(SessionDossierRepository.prototype, 'assign').mockImplementation(() => {
        throw new Error('voll')
      })
      expect(service.changeAssignment(connectionId, id, publicIds.write2, 'assign', record)).toBe(
        'failed'
      )
      expect(record).toHaveBeenCalledWith({ entries: [id], dossiers: [publicIds.write2] })
      expect(undo).not.toHaveBeenCalled()
    })
  })

  describe('changeAssignment', () => {
    let events: ReturnType<typeof vi.fn<(channel: string) => void>>

    beforeEach(async () => {
      // Offene Meldungen aus dem Aufbau abwarten
      await new Promise(setImmediate)
      events = vi.fn()
      setChangeEventSenderForTests((channel) => events(channel))
    })

    afterEach(() => setChangeEventSenderForTests(null))

    const assign = (id: string, key: Key): string =>
      service.changeAssignment(connectionId, id, publicIds[key], 'assign', record)
    const unassign = (id: string, key: Key): string =>
      service.changeAssignment(connectionId, id, publicIds[key], 'unassign', record)
    const assignments = (): unknown[] =>
      db.prepare('SELECT * FROM session_dossiers ORDER BY session_id, dossier_id').all()
    const dossiersOf = (id: string): string[] =>
      new SessionDossierRepository(db)
        .listForSession(id)
        .map((ref) => ref.id)
        .sort()
    const sentEvents = async (): Promise<string[]> => {
      await new Promise(setImmediate)
      return events.mock.calls.map(([channel]) => channel as string).sort()
    }
    const unchanged = async (run: () => string, expected: string): Promise<void> => {
      const before = assignments()
      expect(run()).toBe(expected)
      expect(assignments()).toEqual(before)
      expect(await sentEvents()).toEqual([])
      expect(outdated).not.toHaveBeenCalled()
      expect(onSaved).not.toHaveBeenCalled()
    }

    it('AK 1: ordnet zusätzlich zu und meldet beide Änderungen', async () => {
      const { id } = addEntry()
      expect(assign(id, 'write2')).toBe('changed')
      expect(dossiersOf(id)).toEqual([dossiers.write, dossiers.write2].sort())
      expect(await sentEvents()).toEqual(['dossiers:changed', 'sessions:changed'])
      expect(outdated).not.toHaveBeenCalled()
      expect(onSaved).not.toHaveBeenCalled()
    })

    it('AK 1: Schreibrecht in einem der bisherigen Dossiers genügt', () => {
      const { id } = addEntry({ to: [dossiers.read, dossiers.write] })
      expect(assign(id, 'write2')).toBe('changed')
    })

    it.each([[['read']], [['read', 'foreign']]] as const)(
      'AK 1: liegt der Eintrag nur in %j, wird nicht zugeordnet',
      async (keys) => {
        const { id } = addEntry({ to: keys.map((key) => dossiers[key]) })
        await unchanged(() => assign(id, 'write'), 'entry-read-only')
      }
    )

    it.each(['assign', 'unassign'] as const)(
      '%s: Ziel nur lesbar, fremd oder unbekannt',
      async (action) => {
        const { id } = addEntry({ to: [dossiers.write, dossiers.read, dossiers.foreign] })
        const run = (publicId: string) => (): string =>
          service.changeAssignment(connectionId, id, publicId, action, record)
        await unchanged(run(publicIds.read), 'dossier-read-only')
        await unchanged(run(publicIds.foreign), 'dossier-not-found')
        await unchanged(run('ZZZZ-ZZZZ'), 'dossier-not-found')
      }
    )

    it('AK 2: löst, wenn ein anderes schreibbares Dossier bleibt', async () => {
      const { id } = addEntry({ to: [dossiers.write, dossiers.write2] })
      expect(unassign(id, 'write')).toBe('changed')
      expect(dossiersOf(id)).toEqual([dossiers.write2])
      expect(await sentEvents()).toEqual(['dossiers:changed', 'sessions:changed'])
      expect(outdated).toHaveBeenCalledWith('sessionIds', [id])
      expect(outdated).toHaveBeenCalledWith('dossierIds', [dossiers.write])
      expect(onSaved).not.toHaveBeenCalled()
    })

    it.each([[['write']], [['write', 'read']], [['write', 'foreign']]] as const)(
      'AK 2: aus %j wird nicht gelöst',
      async (keys) => {
        const { id } = addEntry({ to: keys.map((key) => dossiers[key]) })
        await unchanged(() => unassign(id, 'write'), 'last-writable')
      }
    )

    it('PC 1: ein bereits erreichter Zustand ändert nichts', async () => {
      const { id } = addEntry()
      await unchanged(() => assign(id, 'write'), 'unchanged')
      await unchanged(() => unassign(id, 'write2'), 'unchanged')
    })

    it('fremde, unbekannte, unfertige und gelöschte Einträge', async () => {
      const foreign = addEntry({ to: [dossiers.foreign] })
      const processing = addEntry({ status: 'processing' })
      const deleted = addEntry()
      sessions.markDeleting(deleted.id)
      for (const id of [foreign.id, 'weg', processing.id, deleted.id]) {
        await unchanged(() => assign(id, 'write2'), 'entry-not-found')
        await unchanged(() => unassign(id, 'write'), 'entry-not-found')
      }
    })

    it('ein entzogenes Recht gilt beim nächsten Aufruf', async () => {
      const { id } = addEntry()
      expect(assign(id, 'write2')).toBe('changed')
      new AiConnectionService(db).setRights(connectionId, [
        { dossierId: dossiers.write, right: 'read' },
        { dossierId: dossiers.write2, right: 'write' }
      ])
      const before = assignments()
      expect(unassign(id, 'write')).toBe('dossier-read-only')
      expect(unassign(id, 'write2')).toBe('last-writable')
      expect(assignments()).toEqual(before)
    })

    it('Lösen nimmt nur die Sprecherzuordnung dieses Dossiers mit', () => {
      const { id } = addEntry({ to: [dossiers.write, dossiers.write2] })
      const speakers = new SessionSpeakerService(db)
      for (const [speakerKey, dossierId] of [
        ['A', dossiers.write],
        ['B', dossiers.write2]
      ]) {
        const result = speakers.assign({
          sessionId: id,
          dossierId,
          speakerKey,
          speakerKeys: ['A', 'B', 'C'],
          target: { kind: 'newPerson', role: 'Mutter' }
        })
        expect(result.ok).toBe(true)
      }
      db.prepare("INSERT INTO session_therapists VALUES (?, ?, 'user')").run(id, 'C')
      const count = (table: string): unknown[] => db.prepare(`SELECT * FROM ${table}`).all()
      const therapists = count('session_therapists')
      expect(unassign(id, 'write')).toBe('changed')
      expect(db.prepare('SELECT DISTINCT dossier_id AS d FROM session_speakers').all()).toEqual([
        { d: dossiers.write2 }
      ])
      expect(count('session_therapists')).toEqual(therapists)
    })

    it('PDF, laufende Zusammenfassung und kaputte Datei: Eintrag und Datei bleiben', () => {
      const pdf = addEntry({ type: 'pdf' })
      const summarizing = addEntry()
      db.prepare(
        `INSERT INTO task_queue (id, session_id, type, status, created_at)
         VALUES ('t', ?, 'summarization', 'pending', ?)`
      ).run(summarizing.id, new Date().toISOString())
      const broken = addEntry()
      writeFileSync(broken.path, 'kaputt')
      for (const { id, path } of [pdf, summarizing, broken]) {
        const before = snapshot(id, path)
        expect(assign(id, 'write2')).toBe('changed')
        expect(unassign(id, 'write')).toBe('changed')
        expect(snapshot(id, path)).toBe(before)
      }
    })

    it.each(['assign', 'unassign'] as const)(
      '%s: ein Fehler beim Speichern ändert nichts und loggt keine IDs',
      async (action) => {
        const { id } = addEntry(
          action === 'assign' ? {} : { to: [dossiers.write, dossiers.write2] }
        )
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(SessionDossierRepository.prototype, action).mockImplementation(() => {
          throw new Error(`voll ${id}`)
        })
        const key = action === 'assign' ? 'write2' : 'write'
        await unchanged(
          () => service.changeAssignment(connectionId, id, publicIds[key], action, record),
          'failed'
        )
        expect(log).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(log.mock.calls)).not.toContain(id)
      }
    )
  })

  describe('addNote (#265)', () => {
    const add = (input: { text?: string; entryIds?: string[]; publicIds?: string[] }) =>
      service.addNote(
        connectionId,
        {
          text: input.text ?? 'Analyse',
          entryIds: input.entryIds ?? [],
          publicIds: input.publicIds ?? []
        },
        record
      )
    const links = (): number =>
      (
        db
          .prepare(
            'SELECT (SELECT COUNT(*) FROM note_dossiers) + (SELECT COUNT(*) FROM note_sources) AS n'
          )
          .get() as { n: number }
      ).n
    const stored = (): string[] => db.prepare('SELECT text FROM notes').pluck().all() as string[]

    it('AK 1: verknüpft mit Eintrag, Dossier oder beidem, doppelte IDs einmal', () => {
      const { id } = addEntry()
      // Ohne verlangtes Dossier kommt sie in die änderbaren Dossiers des Eintrags
      expect(add({ entryIds: [id, id] })).toMatchObject({ ok: true, entries: 1, dossiers: 1 })
      expect(add({ publicIds: [publicIds.write] })).toMatchObject({
        ok: true,
        entries: 0,
        dossiers: 1
      })
      expect(
        add({ entryIds: [id], publicIds: [publicIds.write, publicIds.write2, publicIds.write] })
      ).toMatchObject({ ok: true, entries: 1, dossiers: 2 })
      expect(links()).toBe(6)
    })

    it('AK 1: eine unbrauchbare Verknüpfung speichert nichts und nennt ihre Stelle', () => {
      const writable = addEntry().id
      const readOnly = addEntry({ to: [dossiers.read] }).id
      const hidden = addEntry({ to: [dossiers.foreign] }).id

      expect(add({ entryIds: [writable, hidden] })).toEqual({
        ok: false,
        reason: 'entry-not-found',
        index: 1
      })
      expect(add({ entryIds: ['unbekannt'] })).toEqual({
        ok: false,
        reason: 'entry-not-found',
        index: 0
      })
      expect(add({ publicIds: [publicIds.write, publicIds.foreign] })).toEqual({
        ok: false,
        reason: 'dossier-not-found',
        index: 1
      })
      expect(add({ entryIds: [writable, readOnly] })).toEqual({
        ok: false,
        reason: 'entry-read-only',
        index: 1
      })
      expect(add({ entryIds: [writable], publicIds: [publicIds.read] })).toEqual({
        ok: false,
        reason: 'dossier-read-only',
        index: 0
      })
      expect(stored()).toEqual([])
    })

    it('leer und zu lang, gemessen nach dem Normalisieren', () => {
      const publicIdList = [publicIds.write]
      expect(add({ text: ' \n\u200B ', publicIds: publicIdList })).toEqual({
        ok: false,
        reason: 'empty'
      })
      for (const text of ['x'.repeat(20_001), '\uFB03'.repeat(8_000)]) {
        expect(add({ text, publicIds: publicIdList })).toEqual({ ok: false, reason: 'too-long' })
      }
      expect(add({ text: ' a\u200Bb\r\nc ', publicIds: publicIdList }).ok).toBe(true)
      expect(stored()).toEqual(['ab\nc'])
    })

    it('ein zwischen zwei Aufrufen entzogenes Recht gilt sofort', () => {
      const publicIdList = [publicIds.write]
      expect(add({ publicIds: publicIdList }).ok).toBe(true)
      new AiConnectionService(db).setRights(connectionId, [
        { dossierId: dossiers.write, right: 'read' }
      ])
      expect(add({ publicIds: publicIdList })).toMatchObject({ reason: 'dossier-read-only' })
      expect(stored()).toHaveLength(1)
    })
  })

  describe('changeNote (#265)', () => {
    const HIDDEN = 'Anna kam heute.\nSie ging früh.'

    function note(text: string, to: string[] = [dossiers.write]): string {
      const id = `note-${++count}`
      new NoteRepository(db).insert(id, text, to, [], { unchecked: false })
      return id
    }
    const stored = (id: string): string => new NoteRepository(db).find(id)!.text
    /** Was die KI-Anwendung liest. */
    function read(id: string): { text: string; stand: string } {
      const items = reader.notes(connectionId, publicIds.write, 1)!.items
      const item = items.find((candidate) => candidate.id === id)!
      if (!item.readable) throw new Error('unlesbar')
      return item
    }
    const change = (noteId: string, text: string, stand = read(noteId).stand) =>
      service.changeNote(connectionId, { noteId, stand, text }, record)

    beforeEach(() => {
      addEntry()
    })

    it('Begriff über einen Platzhalter hinaus: verdeckt, und das Original bleibt', () => {
      new BlocklistRepository(db).create('Anna Tobler', 'PERSON')
      const id = note('')
      new NoteRepository(db).updateContent(
        id,
        {
          document: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'placeholderChip',
                    attrs: {
                      entityId: 'person-1',
                      type: 'PERSON',
                      number: 1,
                      source: 'manual',
                      original: 'Anna'
                    }
                  },
                  { type: 'text', text: ' Tobler kam.' }
                ]
              }
            ]
          },
          entityMap: {}
        },
        'checked'
      )
      expect(read(id).text).toBe('[PERSON 1] [PERSON] kam.')
      expect(change(id, '[PERSON 1] kam.')).toMatchObject({ ok: false })
      expect(change(id, '[PERSON] rief [PERSON 1].')).toMatchObject({ ok: false })
      expect(change(id, '[PERSON 1] [PERSON] kam spät.')).toMatchObject({ ok: true })
      expect(stored(id)).toBe('Anna Tobler kam spät.')
      expect(new NoteRepository(db).find(id)!.pseudoText).toBe('[PERSON 1] Tobler kam spät.')
    })

    it('setzt den verdeckten Klartext wieder ein und nennt den neuen Stand', () => {
      const id = note(HIDDEN)
      expect(read(id).text).toBe('[PERSON] kam heute.\nSie ging früh.')
      const result = change(id, '[PERSON] kam heute.\nSie ging spät und war müde.')
      expect(result).toMatchObject({ ok: true, changed: true })
      expect(stored(id)).toBe('Anna kam heute.\nSie ging spät und war müde.')
      expect(result.ok && result.stand).toBe(read(id).stand)
      expect(record).toHaveBeenCalledWith({ notes: [id] })
      expect(undo).not.toHaveBeenCalled()
    })

    it('füllt einen zusätzlichen Platzhalter ohne Nummer nicht mit einer geratenen Person', () => {
      const id = note(HIDDEN)
      expect(change(id, '[PERSON] kam heute.\n[PERSON] schlug sie.\nSie ging früh.')).toEqual({
        ok: false,
        reason: 'placeholder'
      })
      expect(stored(id)).toBe(HIDDEN)
    })

    it('nimmt eine durch Platzhalter längere Fassung bis zur gelesenen Länge an', () => {
      const text = `${'Anna '.repeat(40)}${'x'.repeat(19_700)}`
      const id = note(text)
      const shown = read(id).text
      expect(shown.length).toBeGreaterThan(20_000)
      expect(change(id, `${shown.slice(0, -1)}y`)).toMatchObject({ ok: true, changed: true })
      expect(stored(id)).toBe(`${text.slice(0, -1)}y`)
      expect(change(id, `${read(id).text}z`)).toEqual({ ok: false, reason: 'too-long' })
    })

    it('unverändert zurückgeschickt: nicht schreiben, nicht protokollieren', () => {
      const id = note(HIDDEN)
      expect(change(id, read(id).text)).toMatchObject({ ok: true, changed: false })
      expect(stored(id)).toBe(HIDDEN)
      expect(record).not.toHaveBeenCalled()
    })

    it.each([
      ['weggelassener Platzhalter', 'Sie kam.', 'placeholder'],
      ['einer von zweien weggelassen', '[PERSON] und sie.', 'placeholder'],
      ['angeklebtes Zeichen', 'x[PERSON] und [PERSON].', 'protected'],
      ['leer', ' \n ', 'empty'],
      ['zu lang', `[PERSON] [PERSON] ${'x'.repeat(20_000)}`, 'too-long']
    ])('verliert und verrät nie verdeckten Text: %s', (_name, text, reason) => {
      const id = note('Anna und Anna.')
      expect(change(id, text)).toEqual({ ok: false, reason })
      expect(stored(id)).toBe('Anna und Anna.')
      expect(record).not.toHaveBeenCalled()
    })

    it('verschiedene Personen hinter demselben Platzhalter lassen sich nicht tauschen', () => {
      new BlocklistRepository(db).create('Berta', 'PERSON')
      const id = note('Anna schlägt Berta.')
      expect(change(id, '[PERSON] wird von [PERSON] geschlagen.')).toEqual({
        ok: false,
        reason: 'placeholder'
      })
      expect(change(id, '[PERSON] schlägt [PERSON]. Danach Ruhe.')).toMatchObject({ ok: true })
      expect(stored(id)).toBe('Anna schlägt Berta. Danach Ruhe.')
    })

    it('ein neuer Platzhalter ohne Nummer in einer Notiz ohne verdeckten Text wird abgelehnt', () => {
      const id = note('Nichts Verdecktes.')
      expect(change(id, '[PERSON] kam.')).toEqual({ ok: false, reason: 'placeholder' })
    })

    it('entfernte Sicht-Zeile: die Notiz ändert nur die Person', () => {
      const text = 'Sprechernamen aus der Sicht von «Patientendossier Anna Muster».\nVerlauf.'
      const id = note(text)
      expect(change(id, 'Neuer Verlauf.')).toEqual({ ok: false, reason: 'protected' })
      expect(stored(id)).toBe(text)
    })

    it('wiederhergestellter Klartext darf über der Grenze liegen', () => {
      const id = note('Anna.')
      expect(change(id, `[PERSON] ${'x'.repeat(19_991)}`)).toMatchObject({ ok: true })
      expect(stored(id).length).toBeLessThanOrEqual(20_000)
      const long = note('Annabelle-Sophie.')
      new BlocklistRepository(db).create('Annabelle-Sophie', 'PERSON')
      expect(change(long, `[PERSON] ${'x'.repeat(19_991)}`)).toMatchObject({ ok: true })
      expect(stored(long).length).toBeGreaterThan(20_000)
    })

    it('veralteter Stand: nach Änderung der Person oder der Schwärzung', () => {
      const id = note(HIDDEN)
      const { stand } = read(id)
      new NoteRepository(db).updateContent(id, { text: `${HIDDEN} Nachtrag.` }, 'keep')
      expect(change(id, 'x', stand)).toEqual({ ok: false, reason: 'stale' })
      const next = read(id).stand
      new BlocklistRepository(db).create('Nachtrag', 'SONSTIGES')
      expect(change(id, 'x', next)).toEqual({ ok: false, reason: 'stale' })
      expect(change(id, 'x', 'erfunden')).toEqual({ ok: false, reason: 'stale' })
      expect(stored(id)).toBe(`${HIDDEN} Nachtrag.`)
    })

    it('AK 10/11: Schreibrecht auf alle Dossiers, sonst nichts', () => {
      const none = note('a', [])
      const half = note('a', [dossiers.write, dossiers.foreign])
      const readOnly = note('a', [dossiers.write, dossiers.read])
      const both = note('a', [dossiers.write, dossiers.write2])
      for (const id of [none, half, 'unbekannt']) {
        expect(change(id, 'b', '1-x')).toEqual({ ok: false, reason: 'not-found' })
      }
      expect(change(readOnly, 'b')).toEqual({ ok: false, reason: 'read-only' })
      expect(change(both, 'b')).toMatchObject({ ok: true })
      expect(stored(both)).toBe('b')
    })

    it('AK 10: nach einer Änderung des Users ist die Notiz bis zur Pseudonymisierung unbekannt', () => {
      const id = note(HIDDEN)
      const { stand } = read(id)
      new NoteRepository(db).updateContent(id, { text: 'Neu.' }, 'user')
      expect(change(id, 'x', stand)).toEqual({ ok: false, reason: 'not-found' })
      expect(reader.notes(connectionId, publicIds.write, 1)!.total).toBe(0)
      new NoteRepository(db).updateContent(id, { text: 'Neu.' }, 'checked')
      expect(read(id).text).toBe('Neu.')
    })

    describe('Notiz mit Platzhaltern', () => {
      const attrs = (number: number, original: string, entityId = `person-${number}`) => ({
        entityId,
        type: 'PERSON' as const,
        number,
        source: 'ner' as const,
        original
      })
      const chip = (number: number, original: string, entityId?: string) => ({
        type: 'placeholderChip',
        attrs: attrs(number, original, entityId)
      })
      const t = (text: string) => ({ type: 'text', text })
      function chipped(...lines: object[][]): string {
        const id = note('leer')
        const content = lines.map((c) => ({ type: 'paragraph', content: c }))
        const entityMap = {
          'person-1': {
            original: 'Berta Berg',
            placeholder: '[PERSON 1]',
            type: 'PERSON' as const,
            source: 'ner' as const
          },
          'person-2': {
            original: 'Clara',
            placeholder: '[PERSON 2]',
            type: 'PERSON' as const,
            source: 'ner' as const
          }
        }
        new NoteRepository(db).updateContent(
          id,
          { document: { type: 'doc', content }, entityMap },
          'checked'
        )
        return id
      }
      const row = (id: string) => new NoteRepository(db).find(id)!

      it('liest Platzhalter mit Nummer und denselben Namen im Text ohne', () => {
        const id = chipped([chip(1, 'Berta Berg'), t(' kam. Berta ging.')])
        expect(read(id).text).toBe('[PERSON 1] kam. [PERSON] ging.')
      })

      it('setzt die Originale in die Platzhalter und den Klartext wieder ein', () => {
        const id = chipped([chip(1, 'Berta Berg'), t(' traf '), chip(2, 'Clara'), t('.')])
        const result = change(id, '[PERSON 2] traf [PERSON 1].\nNachtrag [ORT 7].')
        expect(result).toMatchObject({ ok: true, changed: true })
        expect(result.ok && result.stand).toBe(read(id).stand)
        expect(row(id).text).toBe('Clara traf Berta Berg.\nNachtrag [ORT 7].')
        expect(row(id).pseudoText).toBe('[PERSON 2] traf [PERSON 1].\nNachtrag [ORT 7].')
        expect(row(id).unchecked).toBe(0)
        expect(Object.keys(JSON.parse(row(id).entityMap!))).toEqual(['person-2', 'person-1'])
      })

      it.each([
        ['weggelassen', '[PERSON 1] kam.'],
        ['verdoppelt', '[PERSON 1] und [PERSON 2], dann [PERSON 1].'],
        ['vertauscht gegen ein neues', '[PERSON 1] und [PERSON 3].']
      ])('lehnt ab: Platzhalter %s', (_name, text) => {
        const id = chipped([chip(1, 'Berta Berg'), t(' und '), chip(2, 'Clara'), t('.')])
        const before = row(id)
        expect(change(id, text)).toEqual({ ok: false, reason: 'placeholder' })
        expect(row(id)).toEqual(before)
        expect(record).not.toHaveBeenCalled()
      })

      it.each([
        [
          'zwei Schreibweisen',
          [chip(1, 'Berta Berg'), t(' rief. Dann kam '), chip(1, 'Berg'), t('.')]
        ],
        ['Chip und wörtliches Token', [chip(1, 'Berta Berg'), t(' rief. Dann kam [PERSON 1].')]]
      ])('%s hinter einem Token: nur an unveränderten Stellen', (_name, content) => {
        const id = chipped(content)
        const before = row(id)
        const shown = read(id).text
        expect(change(id, 'Dann kam [PERSON 1]. [PERSON 1] rief.')).toEqual({
          ok: false,
          reason: 'placeholder'
        })
        expect(change(id, `${shown}\nRuhe.`)).toMatchObject({ ok: true })
        expect(row(id).text).toBe(`${before.text}\nRuhe.`)
        expect(JSON.parse(row(id).doc!).content[0]).toEqual(JSON.parse(before.doc!).content[0])
      })
    })

    it('eine kaputte Quelle verhindert die Änderung', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const id = note('a')
      writeFileSync(addEntry().path, 'kaputt')
      expect(change(id, 'b', '1-x')).toEqual({ ok: false, reason: 'unreadable' })
    })

    it('Speicherfehler nimmt «geändert» zurück', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const id = note('a')
      const { stand } = read(id)
      vi.spyOn(NoteRepository.prototype, 'updateContent').mockImplementation(() => {
        throw new Error('voll')
      })
      expect(change(id, 'b', stand)).toEqual({ ok: false, reason: 'failed' })
      expect(undo).toHaveBeenCalledTimes(1)
    })
  })
})
