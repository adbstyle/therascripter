// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'
import { runMigrations } from '../../connection'

vi.mock('electron', () => ({ app: {} }))

describe('Migration 033 — bookmarks of PDF works', () => {
  let db: Database.Database

  afterEach(() => db.close())

  it('marks the PDFs of the stock for two attempts, nothing else', () => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 32)
    )
    const add = db.prepare(
      `INSERT INTO literature_works (id, format, file_name, title, created_at, updated_at)
       VALUES (?, ?, 'a', 'T', 't', 't')`
    )
    add.run('pdf', 'pdf')
    add.run('epub', 'epub')
    runMigrations(db)
    add.run('new', 'pdf')

    expect(
      db.prepare('SELECT id, toc_attempts_left AS n FROM literature_works ORDER BY id').all()
    ).toEqual([
      { id: 'epub', n: 0 },
      { id: 'new', n: 0 },
      { id: 'pdf', n: 2 }
    ])
    expect(db.prepare('SELECT MAX(version) FROM schema_version').pluck().get()).toBe(33)
  })
})
