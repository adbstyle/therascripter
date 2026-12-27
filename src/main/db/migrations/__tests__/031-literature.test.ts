// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'
import { runMigrations } from '../../connection'

vi.mock('electron', () => ({ app: {} }))

describe('Migration 031 — Fachliteratur', () => {
  let db: Database.Database

  afterEach(() => db.close())

  const all = (sql: string): unknown[] => db.prepare(sql).all()

  function setup(): void {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 30)
    )
    db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
         created_at, updated_at) VALUES ('d1', 'A', 'B', 'a', 'b', 't', 't')`
    ).run()
    db.exec(`
      INSERT INTO sessions (id, title, type, status, created_at, updated_at)
        VALUES ('s1', 'S', 'audio', 'review', 't', 't');
      INSERT INTO session_dossiers VALUES ('s1', 'd1', 't');
      INSERT INTO notes (id, text, created_at, updated_at) VALUES ('n1', 'x', 't', 't');
      INSERT INTO recent_items (session_id, opened_at) VALUES ('s1', '2026-01-01');
      INSERT INTO recent_items (dossier_id, opened_at) VALUES ('d1', '2026-01-02');
      INSERT INTO recent_items (note_id, opened_at) VALUES ('n1', '2026-01-03');
    `)
    runMigrations(
      db,
      migrations.filter((m) => m.version <= 31)
    )
  }

  function addWork(id: string, extra = ''): void {
    db.exec(`
      INSERT INTO literature_works (id, format, file_name, title, created_at, updated_at${extra ? ', deleting_at' : ''})
        VALUES ('${id}', 'pdf', 'a.pdf', 'T', 't', 't'${extra ? `, '${extra}'` : ''})`)
  }

  it('behält alle Zeilen von «Zuletzt geöffnet» und verletzt keine Verweise', () => {
    setup()
    expect(
      all(
        'SELECT dossier_id, session_id, note_id, work_id, opened_at FROM recent_items ORDER BY id'
      )
    ).toEqual([
      { dossier_id: null, session_id: 's1', note_id: null, work_id: null, opened_at: '2026-01-01' },
      { dossier_id: 'd1', session_id: null, note_id: null, work_id: null, opened_at: '2026-01-02' },
      { dossier_id: null, session_id: null, note_id: 'n1', work_id: null, opened_at: '2026-01-03' }
    ])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.prepare('SELECT MAX(version) FROM schema_version').pluck().get()).toBe(31)
  })

  it('prüft Format, Jahr, Bauauftrag und genau ein Ziel in «Zuletzt geöffnet»', () => {
    setup()
    addWork('w1')
    for (const sql of [
      "UPDATE literature_works SET format = 'doc'",
      'UPDATE literature_works SET year = 999',
      'UPDATE literature_works SET build_gen = 1',
      "UPDATE literature_works SET build_gen = 0, build_queued_at = 't'",
      "INSERT INTO recent_items (work_id, session_id, opened_at) VALUES ('w1', 's1', 't')"
    ]) {
      expect(() => db.exec(sql), sql).toThrow(/CHECK/)
    }
  })

  it('literature_in_dossiers: direkt und über Einträge, ohne Markiertes', () => {
    setup()
    addWork('w1')
    addWork('w2', 't')
    db.exec(`
      INSERT INTO literature_dossiers VALUES ('w1', 'd1', 't'), ('w2', 'd1', 't');
      INSERT INTO literature_sessions VALUES ('w1', 's1', 't'), ('w2', 's1', 't');
    `)
    const view = 'SELECT dossier_id, work_id, session_id FROM literature_in_dossiers ORDER BY 3'
    expect(all(view)).toEqual([
      { dossier_id: 'd1', work_id: 'w1', session_id: null },
      { dossier_id: 'd1', work_id: 'w1', session_id: 's1' }
    ])
    db.exec("UPDATE sessions SET deleting_at = 't'")
    expect(all(view)).toEqual([{ dossier_id: 'd1', work_id: 'w1', session_id: null }])
  })

  it('das Löschen von Eintrag oder Dossier löst nur die Verknüpfung', () => {
    setup()
    addWork('w1')
    db.exec(`
      INSERT INTO literature_dossiers VALUES ('w1', 'd1', 't');
      INSERT INTO literature_sessions VALUES ('w1', 's1', 't');
      DELETE FROM sessions WHERE id = 's1';
      DELETE FROM dossiers WHERE id = 'd1';
    `)
    expect(all('SELECT id FROM literature_works')).toEqual([{ id: 'w1' }])
    expect(all('SELECT * FROM literature_sessions')).toEqual([])
    expect(all('SELECT * FROM literature_dossiers')).toEqual([])
  })
})
