// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { applyTestSchema } from '../../__tests__/test-utils'

describe('Migration 026 — Zugriffsprotokoll', () => {
  let db: Database.Database

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    db.prepare(
      `INSERT INTO ai_connections (id, client, name, name_norm, created_at, updated_at)
       VALUES ('c', 'claude-code', 'Code', 'code', '2026-01-01', '2026-01-01')`
    ).run()
  })

  afterEach(() => db.close())

  const insert = (values: Partial<Record<string, unknown>> = {}): void => {
    db.prepare(
      `INSERT INTO ai_accesses (connection_id, at, tool, changed, objects)
       VALUES (@connection, '2026-01-01', @tool, @changed, @objects)`
    ).run({ connection: 'c', tool: 'x', changed: 0, objects: '{}', ...values })
  }

  it('prüft Werkzeugname, «changed», JSON und Verbindung', () => {
    expect(() => insert({ tool: '' })).toThrow(/CHECK/)
    expect(() => insert({ tool: 'x'.repeat(65) })).toThrow(/CHECK/)
    expect(() => insert({ changed: 2 })).toThrow(/CHECK/)
    expect(() => insert({ objects: '{' })).toThrow(/CHECK/)
    expect(() => insert({ connection: 'fremd' })).toThrow(/FOREIGN KEY/)
  })

  it('die Zeilen gehen mit ihrer Verbindung', () => {
    insert()
    db.prepare('DELETE FROM ai_connections').run()
    expect(db.prepare('SELECT COUNT(*) FROM ai_accesses').pluck().get()).toBe(0)
  })
})
