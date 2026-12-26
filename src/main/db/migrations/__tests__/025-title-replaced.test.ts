// @vitest-environment node
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'

describe('Migration 025', () => {
  it('nur PDFs mit Zusammenfassungslauf gelten als umbenannt', () => {
    const db = new Database(':memory:')
    for (const m of migrations.filter((m) => m.version < 25)) db.exec(m.sql)
    const insert = db.prepare(
      `INSERT INTO sessions (id, title, type, status, created_at, updated_at, summarized_at)
       VALUES (?, 't', ?, 'review', 'x', 'x', ?)`
    )
    insert.run('pdf-neu', 'pdf', null)
    insert.run('pdf-zusammengefasst', 'pdf', '2026-01-01')
    insert.run('audio', 'audio', '2026-01-01')
    db.exec(migrations.find((m) => m.version === 25)!.sql)
    expect(db.prepare('SELECT id FROM sessions WHERE title_replaced = 1').pluck().all()).toEqual([
      'pdf-zusammengefasst'
    ])
    db.close()
  })
})
