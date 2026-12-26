// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'

describe('Migration 027 — Notizen', () => {
  let db: Database.Database

  afterEach(() => db.close())

  function migrate(from: number, to: number): void {
    for (const migration of migrations) {
      if (migration.version > from && migration.version <= to) db.exec(migration.sql)
    }
  }

  const all = (sql: string): unknown[] => db.prepare(sql).all()

  function setup(): void {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    migrate(0, 26)
    for (const id of ['d1', 'd2']) {
      db.prepare(
        `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
           created_at, updated_at) VALUES (?, 'A', 'B', 'a', 'b', 't', 't')`
      ).run(id)
    }
    for (const id of ['s1', 's2']) {
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, created_at, updated_at)
         VALUES (?, 'S', 'audio', 'review', 't', 't')`
      ).run(id)
    }
    db.exec(`
      INSERT INTO session_dossiers VALUES ('s1', 'd1', 't'), ('s1', 'd2', 't');
      INSERT INTO ai_notes VALUES ('entry', 'nur Eintrag', '2026-01-01'),
        ('both', 'beides', '2026-01-02'), ('unassigned', 'ohne', '2026-01-03');
      INSERT INTO ai_note_links (note_id, session_id) VALUES ('entry', 's1'), ('both', 's1'),
        ('unassigned', 's2');
      INSERT INTO ai_note_links (note_id, dossier_id) VALUES ('both', 'd1');
      INSERT INTO recent_items (session_id, opened_at) VALUES ('s1', '2026-01-01');
      INSERT INTO recent_items (dossier_id, opened_at) VALUES ('d1', '2026-01-02');
    `)
    migrate(26, 27)
  }

  it('übernimmt Notizen, Zuordnungen, Quellen und «Zuletzt geöffnet»', () => {
    setup()
    expect(all('SELECT id, text, created_at, updated_at, rev FROM notes ORDER BY id')[0]).toEqual({
      id: 'both',
      text: 'beides',
      created_at: '2026-01-02',
      updated_at: '2026-01-02',
      rev: 1
    })
    expect(all('SELECT note_id, dossier_id FROM note_dossiers ORDER BY 1, 2')).toEqual([
      { note_id: 'both', dossier_id: 'd1' },
      { note_id: 'entry', dossier_id: 'd1' },
      { note_id: 'entry', dossier_id: 'd2' }
    ])
    expect(all('SELECT note_id, origin FROM note_sources ORDER BY 1')).toEqual([
      { note_id: 'both', origin: 1 },
      { note_id: 'entry', origin: 1 },
      { note_id: 'unassigned', origin: 1 }
    ])
    expect(all('SELECT dossier_id, session_id, note_id FROM recent_items ORDER BY id')).toEqual([
      { dossier_id: null, session_id: 's1', note_id: null },
      { dossier_id: 'd1', session_id: null, note_id: null }
    ])
    expect(all("SELECT name FROM sqlite_master WHERE name LIKE '%ai_note%'")).toEqual([])
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('das Löschen von Eintrag oder Dossier lässt die Notiz stehen', () => {
    setup()
    db.exec(`UPDATE sessions SET deleting_at = 't' WHERE id = 's1';
      DELETE FROM sessions WHERE id = 's1'; DELETE FROM dossiers WHERE id = 'd1';`)
    expect(all('SELECT id FROM notes')).toHaveLength(3)
    expect(all('SELECT * FROM note_sources')).toHaveLength(1)
  })

  it('«Zuletzt geöffnet» nennt genau ein Ziel', () => {
    setup()
    const insert = db.prepare(
      'INSERT INTO recent_items (session_id, note_id, opened_at) VALUES (?, ?, ?)'
    )
    expect(() => insert.run('s2', 'both', 't')).toThrow(/CHECK/)
    expect(() => insert.run(null, null, 't')).toThrow(/CHECK/)
    insert.run(null, 'both', 't')
    db.exec("DELETE FROM notes WHERE id = 'both'")
    expect(all('SELECT * FROM recent_items WHERE note_id IS NOT NULL')).toEqual([])
  })
})
