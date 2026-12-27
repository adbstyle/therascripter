// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { ACCESSES_PER_PAGE, AiAccessRepository } from '../repositories/AiAccessRepository'
import { NoteRepository } from '../repositories/NoteRepository'
import { LiteratureRepository } from '../repositories/LiteratureRepository'
import { SessionRepository } from '../repositories/SessionRepository'
import { AiConnectionService } from '../../ai/AiConnectionService'
import { DossierService } from '../../services/DossierService'
import { applyTestSchema } from './test-utils'

describe('AiAccessRepository (#266)', () => {
  let db: Database.Database
  let accesses: AiAccessRepository
  let connection: string
  let other: string

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    accesses = new AiAccessRepository(db)
    const connections = new AiConnectionService(db)
    const connect = (client: 'claude-desktop' | 'claude-code', name: string): string => {
      const result = connections.accept(client, name, [])
      if (!result.ok) throw new Error(result.reason)
      return result.connection.id
    }
    connection = connect('claude-desktop', 'Praxis')
    other = connect('claude-code', 'Code')
  })

  afterEach(() => db.close())

  const add = (tool = 'eintrag_lesen'): number => accesses.add(connection, tool, {}, false)

  it('blättert lückenlos und ohne Doppelte, auch mit neuen dazwischen', () => {
    const ids = Array.from({ length: 120 }, () => add())
    accesses.add(other, 'eintrag_lesen', {}, false)
    const first = accesses.page(connection, null)
    expect(first.accesses).toHaveLength(ACCESSES_PER_PAGE)
    expect(first.hasOlder).toBe(true)
    add()
    const second = accesses.page(connection, first.accesses.at(-1)!.id)
    const third = accesses.page(connection, second.accesses.at(-1)!.id)
    expect(third.hasOlder).toBe(false)
    expect(
      [first, second, third].flatMap((page) => page.accesses.map((access) => access.id))
    ).toEqual(ids.reverse())
  })

  it('löst Werke aus beiden Listen auf; entfernte fehlen (#284)', () => {
    const works = new LiteratureRepository(db)
    for (const id of ['w1', 'w2', 'w3']) {
      works.create({ id, format: 'pdf', fileName: 'f.pdf', title: id, author: 'A', year: 2000 })
    }
    accesses.add(connection, 'literatur_lesen', { works: ['w1', 'w3'] }, false)
    accesses.add(connection, 'literatur_auflisten', { workInfos: ['w2', 'weg'] }, false)
    works.markDeleting('w3')
    const page = accesses.page(connection, null)
    expect(page.works.map((work) => work.id).sort()).toEqual(['w1', 'w2'])
    expect(page.works[0]).toMatchObject({ author: 'A', year: 2000 })
  })

  it('entdoppelt IDs und lässt leere Listen weg', () => {
    accesses.add(connection, 'x', { entries: ['a', 'a'], dossiers: [] }, true)
    expect(accesses.page(connection, null).accesses[0]).toMatchObject({
      tool: 'x',
      changed: true,
      objects: { entries: ['a'] }
    })
    expect(db.prepare('SELECT objects FROM ai_accesses').pluck().get()).toBe('{"entries":["a"]}')
  })

  it('löst Namen auf; Gelöschtes fehlt, die Zeile bleibt (PC 3)', () => {
    const sessions = new SessionRepository(db)
    const dossiers = new DossierService(db)
    const created = dossiers.create({ firstName: 'Anna', lastName: 'Meier' })
    if (!created.ok) throw new Error(created.reason)
    const { publicId } = created.dossier
    const kept = sessions.create({ title: 'Bleibt', type: 'audio' }).id
    const marked = sessions.create({ title: 'Markiert', type: 'pdf' }).id
    new NoteRepository(db).insert('note-1', 'geheim', [], [kept])
    accesses.add(
      connection,
      'notizen_lesen',
      { entries: [kept, marked, 'weg'], dossiers: [publicId], notes: ['note-1', 'weg'] },
      false
    )
    sessions.markDeleting(marked)

    const page = accesses.page(connection, null)
    expect(page.entries).toEqual([expect.objectContaining({ id: kept, title: 'Bleibt' })])
    expect(page.dossiers).toEqual([expect.objectContaining({ publicId, lastName: 'Meier' })])
    expect(page.notes).toEqual([{ id: 'note-1', createdAt: expect.any(String) }])
    expect(page.accesses[0].objects.entries).toEqual([kept, marked, 'weg'])
    expect(JSON.stringify(page)).not.toContain('geheim')
  })

  it('markUnchanged entfernt nur die Notiz', () => {
    const id = accesses.add(connection, 'x', { entries: ['a'], notes: ['n'] }, true)
    accesses.markUnchanged(id)
    expect(accesses.page(connection, null).accesses[0]).toMatchObject({
      changed: false,
      objects: { entries: ['a'] }
    })
  })

  it('nutzt den Index', () => {
    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM ai_accesses
         WHERE connection_id = ? AND id < ? ORDER BY id DESC LIMIT 51`
      )
      .all(connection, 10) as { detail: string }[]
    expect(plan.map((row) => row.detail).join()).toContain('idx_ai_accesses_connection')
    expect(plan.map((row) => row.detail).join()).not.toContain('TEMP B-TREE')
  })
})
