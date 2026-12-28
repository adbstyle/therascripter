// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'
import { runMigrations } from '../../connection'

vi.mock('electron', () => ({ app: {} }))

describe('Migration 032 — search in the Fachliteratur', () => {
  let db: Database.Database

  afterEach(() => db.close())

  const count = (table: string): number =>
    db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number

  function addIndex(workId: string): number {
    const id = Number(
      db
        .prepare('INSERT INTO literature_index (work_id, gen, section_count) VALUES (?, 1, 1)')
        .run(workId).lastInsertRowid
    )
    db.prepare("INSERT INTO literature_index_text VALUES (?, '[]', x'00', x'00')").run(id)
    db.prepare('INSERT INTO literature_vectors VALUES (?, 0, NULL)').run(id)
    return id
  }

  function setup(): void {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 31)
    )
    db.exec(`
      INSERT INTO literature_works (id, format, file_name, title, created_at, updated_at, text_gen)
        VALUES ('w1', 'pdf', 'a.pdf', 'T', 't', 't', 1)`)
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 32)
    )
  }

  it('upgrades a database with works and leaves no broken reference', () => {
    setup()
    expect(count('literature_works')).toBe(1)
    expect(count('literature_index')).toBe(0)
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.prepare('SELECT MAX(version) FROM schema_version').pluck().get()).toBe(32)
  })

  it('removes index, text and vectors with the work', () => {
    setup()
    addIndex('w1')
    db.prepare("DELETE FROM literature_works WHERE id = 'w1'").run()
    for (const table of ['literature_index', 'literature_index_text', 'literature_vectors']) {
      expect(count(table), table).toBe(0)
    }
  })

  it('never gives an index id a second time and allows one index per work', () => {
    setup()
    const first = addIndex('w1')
    expect(() => addIndex('w1')).toThrow(/UNIQUE/)
    db.prepare('DELETE FROM literature_index WHERE id = ?').run(first)
    expect(addIndex('w1')).toBeGreaterThan(first)
  })
})
