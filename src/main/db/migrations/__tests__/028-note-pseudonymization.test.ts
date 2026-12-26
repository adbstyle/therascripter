// @vitest-environment node
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'

describe('Migration 028 — Pseudonymisierung von Notizen', () => {
  it('ergänzt die Spalten, Bestand gilt als ungeprüft', () => {
    const db = new Database(':memory:')
    const migrate = (from: number, to: number): void => {
      for (const migration of migrations) {
        if (migration.version > from && migration.version <= to) db.exec(migration.sql)
      }
    }
    migrate(0, 27)
    db.exec("INSERT INTO notes (id, text, created_at, updated_at) VALUES ('n', 'Anna', 't', 't')")
    migrate(27, 28)
    expect(
      db.prepare('SELECT text, doc, entity_map, pseudo_text, unchecked FROM notes').get()
    ).toEqual({ text: 'Anna', doc: null, entity_map: null, pseudo_text: null, unchecked: 1 })
    db.close()
  })
})
