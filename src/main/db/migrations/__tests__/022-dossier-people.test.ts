import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'

type Row = Record<string, unknown>

function migrateUpTo(db: Database.Database, version: number): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY)')
  const current =
    (db.prepare('SELECT MAX(version) as v FROM schema_version').get() as { v: number | null })?.v ??
    0
  for (const m of migrations.filter((m) => m.version > current && m.version <= version)) {
    db.transaction(() => {
      db.exec(m.sql)
      db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(m.version)
    })()
  }
}

// Bestand vor 022: jede Sitzung und jedes Dossier, die ein Update vorfindet.
describe('Migration 022 — dossier people', () => {
  let db: Database.Database

  function all(sql: string): Row[] {
    return db.prepare(sql).all() as Row[]
  }

  function count(table: string): number {
    return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    migrateUpTo(db, 21)
    const insertDossier = db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
         diagnoses, created_at, updated_at)
       VALUES (?, ?, 'Meier', ?, 'meier', 'F41.1', ?, 'u')`
    )
    insertDossier.run('d1', 'Anna', 'anna', '2026-01-01T08:00:00.000Z')
    insertDossier.run('d2', 'Ben', 'ben', '2026-02-01T08:00:00.000Z')
    const insertSession = db.prepare(
      `INSERT INTO sessions (id, title, type, status, summary, created_at, updated_at)
       VALUES (?, 'Sitzung', 'audio', 'review', 'Zusammenfassung', 'a', 'b')`
    )
    insertSession.run('s1')
    insertSession.run('s2')
    const assign = db.prepare(
      `INSERT INTO session_dossiers (session_id, dossier_id, assigned_at) VALUES (?, ?, 'x')`
    )
    assign.run('s1', 'd1')
    assign.run('s1', 'd2')
    assign.run('s2', 'd1')
  })

  afterEach(() => {
    db.close()
  })

  it('keeps sessions, dossiers and assignments unchanged', () => {
    const sessions = all('SELECT * FROM sessions ORDER BY id')
    const dossiers = all('SELECT * FROM dossiers ORDER BY id')
    const assignments = all('SELECT * FROM session_dossiers ORDER BY session_id, dossier_id')

    migrateUpTo(db, 22)

    expect(all('SELECT * FROM sessions ORDER BY id')).toEqual(sessions)
    expect(
      all('SELECT * FROM dossiers ORDER BY id').map(({ role_salt: _salt, ...rest }) => rest)
    ).toEqual(dossiers)
    expect(all('SELECT * FROM session_dossiers ORDER BY session_id, dossier_id')).toEqual(
      assignments
    )
  })

  it('gives every existing dossier exactly one Klient:in 1', () => {
    migrateUpTo(db, 22)

    expect(
      all('SELECT dossier_id, role, number, is_owner, created_at FROM dossier_people ORDER BY 1')
    ).toEqual([
      {
        dossier_id: 'd1',
        role: 'Klient:in',
        number: 1,
        is_owner: 1,
        created_at: '2026-01-01T08:00:00.000Z'
      },
      {
        dossier_id: 'd2',
        role: 'Klient:in',
        number: 1,
        is_owner: 1,
        created_at: '2026-02-01T08:00:00.000Z'
      }
    ])
    const salts = all('SELECT role_salt FROM dossiers').map((r) => r.role_salt)
    expect(new Set(salts).size).toBe(2)
    for (const salt of salts) expect(salt).toMatch(/^[0-9a-f]{32}$/)
  })

  describe('after migrating', () => {
    function insertPerson(id: string, dossierId: string, number: number, isOwner = 0): void {
      db.prepare(
        `INSERT INTO dossier_people (id, dossier_id, role, number, is_owner, created_at)
         VALUES (?, ?, 'Kind', ?, ?, 'x')`
      ).run(id, dossierId, number, isOwner)
    }

    function insertSpeaker(
      sessionId: string,
      dossierId: string,
      key: string,
      personId: string
    ): void {
      db.prepare(
        `INSERT INTO session_speakers (session_id, dossier_id, speaker_key, person_id, source)
         VALUES (?, ?, ?, ?, 'user')`
      ).run(sessionId, dossierId, key, personId)
    }

    beforeEach(() => {
      migrateUpTo(db, 22)
      insertPerson('p1', 'd1', 1)
      insertPerson('p2', 'd2', 1)
    })

    it('rejects a person of another dossier', () => {
      expect(() => insertSpeaker('s1', 'd1', 'A', 'p2')).toThrow(/FOREIGN KEY/)
    })

    it('rejects an assignment to a dossier the session is not assigned to', () => {
      expect(() => insertSpeaker('s2', 'd2', 'A', 'p2')).toThrow(/FOREIGN KEY/)
    })

    it('rejects a second owner and a number that is already taken', () => {
      expect(() => insertPerson('p3', 'd1', 2, 1)).toThrow(/UNIQUE/)
      expect(() => insertPerson('p3', 'd1', 1)).toThrow(/UNIQUE/)
    })

    describe('cascades', () => {
      beforeEach(() => {
        insertSpeaker('s1', 'd1', 'A', 'p1')
        insertSpeaker('s1', 'd2', 'A', 'p2')
        db.prepare("INSERT INTO session_therapists VALUES ('s1', 'B', 'user')").run()
        db.prepare("INSERT INTO person_role_numbers VALUES ('p1', 'k', 1)").run()
        db.prepare("INSERT INTO dossier_role_counters VALUES ('d1', 'k', 1)").run()
      })

      it('unassigning a dossier drops its speakers, not the therapist', () => {
        db.prepare(
          "DELETE FROM session_dossiers WHERE session_id = 's1' AND dossier_id = 'd1'"
        ).run()
        expect(all('SELECT dossier_id FROM session_speakers')).toEqual([{ dossier_id: 'd2' }])
        expect(count('session_therapists')).toBe(1)
      })

      it('deleting a person drops its speakers and remembered numbers, not the counter', () => {
        db.prepare("DELETE FROM dossier_people WHERE id = 'p1'").run()
        expect(all('SELECT person_id FROM session_speakers')).toEqual([{ person_id: 'p2' }])
        expect(count('person_role_numbers')).toBe(0)
        expect(count('dossier_role_counters')).toBe(1)
      })

      it('deleting a dossier drops people, numbers, counters and speakers', () => {
        db.prepare("DELETE FROM dossiers WHERE id = 'd1'").run()
        expect(all('SELECT DISTINCT dossier_id FROM dossier_people')).toEqual([
          { dossier_id: 'd2' }
        ])
        expect(count('person_role_numbers')).toBe(0)
        expect(count('dossier_role_counters')).toBe(0)
        expect(all('SELECT dossier_id FROM session_speakers')).toEqual([{ dossier_id: 'd2' }])
        expect(count('session_therapists')).toBe(1)
      })

      it('deleting a session drops speakers and therapist, not the people', () => {
        const people = count('dossier_people')
        db.prepare("DELETE FROM sessions WHERE id = 's1'").run()
        expect(count('session_speakers')).toBe(0)
        expect(count('session_therapists')).toBe(0)
        expect(count('dossier_people')).toBe(people)
      })
    })
  })
})
