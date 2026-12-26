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
import { AiWriteService, type AiEntryChange } from '../AiWriteService'
import { DossierService } from '../../services/DossierService'
import { onExportOutdated } from '../../services/ChangeEvents'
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
  const dossiers: Record<'write' | 'read' | 'foreign', string> = {
    write: '',
    read: '',
    foreign: ''
  }

  beforeEach(() => {
    failWrite.on = false
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dir = mkdtempSync(join(tmpdir(), 'ai-write-'))
    sessions = new SessionRepository(db)
    reader = new AiReadService(db)
    onSaved = vi.fn()
    service = new AiWriteService(db, reader, onSaved)
    outdated = vi.fn()
    unsubscribe = onExportOutdated(outdated)
    count = 0
    for (const key of ['write', 'read', 'foreign'] as const) {
      const created = new DossierService(db).create({ firstName: key, lastName: 'Nachname' })
      if (!created.ok) throw new Error(created.reason)
      dossiers[key] = created.dossier.id
    }
    const accepted = new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
      { dossierId: dossiers.write, right: 'write' },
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
    service.change(connectionId, id, input)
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

  it('Titel und Zusammenfassung behalten den Wortlaut; Platzhalter werden aufgelöst', () => {
    const { id } = addEntry()
    expect(
      change(id, {
        titel: 'Zweites  Gespräch\nmit [PERSON 1]',
        zusammenfassung: '[PERSON 1] kam.\r\nMehr nicht.'
      })
    ).toEqual({ ok: true, title: true, summary: true, corrections: 0 })
    expect(row(id)).toMatchObject({
      title: 'Zweites Gespräch mit Anna',
      summary: 'Anna kam.\nMehr nicht.',
      summary_model_id: null
    })
    expect(outdated).toHaveBeenCalledWith('sessionIds', [id])
    expect(onSaved).toHaveBeenCalledWith(id)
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
    expect(change(id, { titel: 'x[PERSON 1]' })).toEqual({
      ok: false,
      reason: 'protected',
      index: null
    })
    expect(snapshot(id, path)).toBe(before)
  })

  it('der Dateiname eines PDFs bleibt, wenn die Bezeichnung zurückkommt', () => {
    const { id, path } = addEntry({ type: 'pdf', title: 'Bericht Anna Muster' })
    const view = reader.entry(connectionId, id)
    if (!view?.readable) throw new Error('nicht lesbar')
    const before = snapshot(id, path)
    expect(change(id, { titel: view.title })).toEqual({
      ok: true,
      title: false,
      summary: false,
      corrections: 0
    })
    expect(snapshot(id, path)).toBe(before)
    expect(row(id).title_replaced).toBe(0)
    expect(change(id, { titel: 'Austrittsbericht' })).toMatchObject({ title: true })
    expect(row(id).title_replaced).toBe(1)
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
    const titel = `[PERSON 1] ${'x'.repeat(109)}`
    expect(change(id, { titel })).toMatchObject({ ok: true, title: true })
    expect(row(id).title).toBe(`Anna ${'x'.repeat(109)}`)
  })

  it('ein erratener Wortlaut antwortet wie jeder andere Text', () => {
    const { id } = addEntry()
    expect(change(id, { titel: 'Gespräch mit Anna' })).toMatchObject({ ok: true, title: true })
    expect(change(id, { zusammenfassung: 'Anna war da.' })).toMatchObject({ summary: true })
  })

  it('der erratene Dateiname eines PDFs wird gespeichert und als Titel gelesen', () => {
    const { id } = addEntry({ type: 'pdf', title: 'Austrittsbericht' })
    expect(change(id, { titel: 'Austrittsbericht' })).toMatchObject({ ok: true, title: true })
    expect(row(id).title_replaced).toBe(1)
    expect(reader.entry(connectionId, id)).toMatchObject({ title: 'Austrittsbericht' })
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
})
