import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { migrations } from '../index'
import { runStartupMaintenance } from '../../maintenance'
import { DossierRepository } from '../../repositories/DossierRepository'
import { DOSSIER_PUBLIC_ID_PATTERN } from '../../../../shared/utils/dossier-id'

type Row = Record<string, unknown>

const LONG_NOTE = 'a'.repeat(20_000)
const LONG_ID = 'X'.repeat(50)
/** Tabellen, die an Dossiers oder Sitzungen hängen und unverändert bleiben müssen. */
const DEPENDENT = [
  'sessions ORDER BY id',
  'session_dossiers ORDER BY session_id, dossier_id',
  'dossier_people ORDER BY id',
  'session_speakers ORDER BY session_id, dossier_id, speaker_key',
  'session_therapists ORDER BY session_id, speaker_key',
  'recent_items ORDER BY id'
]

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

// Bestand vor 023: Dossiers mit und ohne selbst vergebene ID samt allem, was daran hängt.
describe('Migration 023 — Dossier-ID', () => {
  let db: Database.Database

  function all(sql: string): Row[] {
    return db.prepare(sql).all() as Row[]
  }

  function dossier(id: string): Row {
    return db.prepare('SELECT * FROM dossiers WHERE id = ?').get(id) as Row
  }

  function publicIds(): string[] {
    return db.prepare('SELECT public_id FROM dossiers ORDER BY id').pluck().all() as string[]
  }

  function issued(): string[] {
    return db.prepare('SELECT public_id FROM issued_dossier_ids').pluck().all() as string[]
  }

  /** Wie eine App-Version vor 023 ein Dossier anlegt: ohne public_id. */
  function insertOldDossier(id: string, externalId: string | null, note = ''): void {
    db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
         external_id, external_id_norm, diagnoses, note, created_at, updated_at)
       VALUES (?, ?, 'Meier', ?, 'meier', ?, ?, 'F41.1', ?, '2026-01-01T08:00:00.000Z', 'u')`
    ).run(id, id, id, externalId, externalId?.toLowerCase() ?? null, note)
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    migrateUpTo(db, 21)
    insertOldDossier('d1', 'PD-4711', 'Erstgespräch\nzweite Zeile')
    insertOldDossier('d2', 'KV-2')
    insertOldDossier('d3', null, 'Nur eine Notiz')
    insertOldDossier('d4', LONG_ID, LONG_NOTE)
    insertOldDossier('d5', null)
    migrateUpTo(db, 22)
    const insertSession = db.prepare(
      `INSERT INTO sessions (id, title, type, status, created_at, updated_at)
       VALUES (?, 'Sitzung', 'audio', 'review', 'a', 'b')`
    )
    insertSession.run('s1')
    insertSession.run('s2')
    db.exec(`
      INSERT INTO session_dossiers VALUES ('s1', 'd1', 'x'), ('s1', 'd2', 'x'), ('s2', 'd1', 'x');
      INSERT INTO dossier_people (id, dossier_id, role, number, created_at)
        VALUES ('p1', 'd1', 'Kind', 1, 'x');
      INSERT INTO session_speakers VALUES ('s1', 'd1', 'A', 'p1', 'user');
      INSERT INTO session_therapists VALUES ('s1', 'B', 'user');
      INSERT INTO recent_items (dossier_id, opened_at) VALUES ('d1', 'x');
      INSERT INTO recent_items (session_id, opened_at) VALUES ('s2', 'y');
    `)
  })

  afterEach(() => {
    db.close()
  })

  it('behält Zuordnungen, Personen, Sprecher und Zuletzt-Einträge', () => {
    const before = DEPENDENT.map((table) => all(`SELECT * FROM ${table}`))

    migrateUpTo(db, 23)

    expect(DEPENDENT.map((table) => all(`SELECT * FROM ${table}`))).toEqual(before)
    for (const rows of before) expect(rows.length).toBeGreaterThan(0)
  })

  it('überträgt die eigene ID unter den unveränderten Notiztext', () => {
    migrateUpTo(db, 23)

    expect(dossier('d1').note).toBe('Erstgespräch\nzweite Zeile\n\nBisherige Dossier-ID: PD-4711')
    expect(dossier('d2').note).toBe('Bisherige Dossier-ID: KV-2')
    expect(dossier('d3').note).toBe('Nur eine Notiz')
    // Über der Eingabegrenze: nichts wird gekürzt
    expect(dossier('d4').note).toBe(`${LONG_NOTE}\n\nBisherige Dossier-ID: ${LONG_ID}`)
    expect(dossier('d5').note).toBe('')
    expect(
      all('SELECT 1 FROM dossiers WHERE external_id IS NOT NULL OR external_id_norm IS NOT NULL')
    ).toEqual([])
    // SQL vergibt keine ID
    expect(publicIds()).toEqual(['', '', '', '', ''])
  })

  // Beim Löschen kennt die App die frühere ID nicht mehr (#209 PC 4)
  it('vergisst letzte Suchanfragen mit einer eigenen ID', () => {
    const insert = db.prepare(
      'INSERT INTO search_recent_queries (query, query_norm, used_at) VALUES (?, ?, ?)'
    )
    insert.run('Akte PD-4711', 'akte pd-4711', '1')
    insert.run('KV-2', 'kv-2', '2')
    insert.run('Schlaf', 'schlaf', '3')

    migrateUpTo(db, 23)

    expect(all('SELECT query FROM search_recent_queries')).toEqual([{ query: 'Schlaf' }])
  })

  it('lässt alle übrigen Spalten unverändert', () => {
    const rest = (): Row[] =>
      all('SELECT * FROM dossiers ORDER BY id').map(
        ({ note: _n, external_id: _e, external_id_norm: _en, public_id: _p, ...row }) => row
      )
    const before = rest()

    migrateUpTo(db, 23)

    expect(rest()).toEqual(before)
  })

  it('begrenzt die Notiz auf 20100 Zeichen', () => {
    migrateUpTo(db, 23)
    const set = db.prepare(`UPDATE dossiers SET note = ? WHERE id = 'd1'`)

    expect(() => set.run('a'.repeat(20_100))).not.toThrow()
    expect(() => set.run('a'.repeat(20_101))).toThrow(/CHECK/)
  })

  describe('beim Start', () => {
    beforeEach(() => {
      migrateUpTo(db, 23)
      runStartupMaintenance(db)
    })

    it('bekommt jedes Dossier eine eigene Dossier-ID, die danach bleibt', () => {
      const ids = publicIds()
      for (const id of ids) expect(id).toMatch(DOSSIER_PUBLIC_ID_PATTERN)
      expect(new Set(ids).size).toBe(5)
      expect(issued().sort()).toEqual([...ids].sort())
      const rows = all('SELECT * FROM dossiers ORDER BY id')

      runStartupMaintenance(db)

      expect(all('SELECT * FROM dossiers ORDER BY id')).toEqual(rows)
      expect(issued()).toHaveLength(5)
    })

    it('ergänzt Dossiers, die eine ältere App-Version angelegt hat', () => {
      insertOldDossier('d6', 'ALT-6', 'Notiz')
      insertOldDossier('d7', null)

      runStartupMaintenance(db)

      expect(dossier('d6')).toMatchObject({
        note: 'Notiz\n\nBisherige Dossier-ID: ALT-6',
        external_id: null,
        external_id_norm: null
      })
      expect(dossier('d6').public_id).toMatch(DOSSIER_PUBLIC_ID_PATTERN)
      expect(dossier('d7').public_id).toMatch(DOSSIER_PUBLIC_ID_PATTERN)
      expect(dossier('d7').note).toBe('')
      expect(new Set(publicIds()).size).toBe(7)
    })

    it('übernimmt eine ID, die eine ältere App-Version nachträglich erfasst hat', () => {
      const publicId = dossier('d5').public_id
      db.exec(`
        INSERT INTO search_recent_queries (query, query_norm, used_at)
          VALUES ('neu-5', 'neu-5', '1'), ('Schlaf', 'schlaf', '2')
      `)
      db.exec(
        `UPDATE dossiers SET external_id = 'NEU-5', external_id_norm = 'neu-5' WHERE id = 'd5'`
      )

      runStartupMaintenance(db)

      expect(dossier('d5')).toMatchObject({
        public_id: publicId,
        note: 'Bisherige Dossier-ID: NEU-5',
        external_id: null
      })
      expect(all('SELECT query FROM search_recent_queries')).toEqual([{ query: 'Schlaf' }])
    })

    it('behält eine ID in ihrer Spalte, die nicht mehr in die Notiz passt', () => {
      db.prepare(
        `UPDATE dossiers SET note = ?, external_id = 'ZU-LANG', external_id_norm = 'zu-lang'
         WHERE id = 'd5'`
      ).run('a'.repeat(20_090))

      runStartupMaintenance(db)

      expect(dossier('d5')).toMatchObject({ note: 'a'.repeat(20_090), external_id: 'ZU-LANG' })
    })

    it('vergibt die ID eines gelöschten Dossiers nie wieder', () => {
      const deleted = dossier('d3').public_id as string
      db.exec(`DELETE FROM dossiers WHERE id = 'd3'`)
      expect(issued()).toContain(deleted)

      // Der Zufall liefert zuerst genau die gelöschte ID, dann eine freie
      const alphabet = '23456789BCDFGHJKMNPQRSTVWXYZ'
      const picks = [...`${deleted.replace('-', '')}ZZZZZZZZ`].map((c) => alphabet.indexOf(c))
      const next = new DossierRepository(db).issuePublicId(() => picks.shift()!)

      expect(next).toBe('ZZZZ-ZZZZ')
      expect(picks).toEqual([])
    })
  })
})
