import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import type { DossierPerson } from '../../../shared/types/Speakers'
import { OWNER_ROLE } from '../../../shared/utils/speakerRoles'

interface PersonRow {
  id: string
  dossier_id: string
  role: string
  number: number
  is_owner: number
  session_count: number
}

function rowToPerson(row: PersonRow): DossierPerson {
  return {
    id: row.id,
    dossierId: row.dossier_id,
    role: row.role,
    number: row.number,
    isOwner: row.is_owner === 1,
    sessionCount: row.session_count
  }
}

/** Eine Person kann mehrere Sprecher derselben Sitzung sein: Sitzungen zählen, nicht Zeilen. */
const PERSON_SELECT = `SELECT p.id, p.dossier_id, p.role, p.number, p.is_owner,
    (SELECT COUNT(DISTINCT s.id)
     FROM session_speakers sp
     JOIN sessions s ON s.id = sp.session_id AND s.deleting_at IS NULL
     WHERE sp.person_id = p.id AND sp.dossier_id = p.dossier_id) AS session_count
  FROM dossier_people p`

/**
 * Personen eines Patientendossiers und ihre Nummern (Migration 022).
 *
 * `roleKey` ist immer der Hash der normalisierten Rolle, nie ihr Text; ihn
 * bildet ausschliesslich der Dienst mit dem Wert aus `roleSalt`.
 */
export class DossierPeopleRepository {
  constructor(private db: Database.Database) {}

  /** Klient:in 1, die Person, der das Dossier gehört. */
  insertOwner(dossierId: string, createdAt: string): void {
    this.db
      .prepare(
        `INSERT INTO dossier_people (id, dossier_id, role, number, is_owner, created_at)
         VALUES (?, ?, ?, 1, 1, ?)`
      )
      .run(randomUUID(), dossierId, OWNER_ROLE, createdAt)
  }

  /**
   * Ergänzt Dossiers, die eine ältere App-Version nach Migration 022 angelegt hat:
   * ihnen fehlen Klient:in 1 und der Zufallswert für `role_key`. Fehlt nichts,
   * wird nichts geschrieben.
   */
  repairDossiers(): void {
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE dossiers SET role_salt = lower(hex(randomblob(16))) WHERE role_salt = ''`)
        .run()
      this.db
        .prepare(
          `INSERT OR IGNORE INTO dossier_people (id, dossier_id, role, number, is_owner, created_at)
           SELECT lower(hex(randomblob(16))), d.id, ?, 1, 1, d.created_at
           FROM dossiers d
           WHERE NOT EXISTS (
             SELECT 1 FROM dossier_people p WHERE p.dossier_id = d.id AND p.is_owner = 1
           )`
        )
        .run(OWNER_ROLE)
    })()
  }

  /** Klient:in 1 zuerst, dann in der Reihenfolge des Anlegens. */
  list(dossierId: string): DossierPerson[] {
    const rows = this.db
      .prepare(
        `${PERSON_SELECT} WHERE p.dossier_id = ? ORDER BY p.is_owner DESC, p.created_at, p.id`
      )
      .all(dossierId) as PersonRow[]
    return rows.map(rowToPerson)
  }

  /** Was mit dem Dossier verschwindet: Personen ausser Klient:in 1, Sitzungen mit Zuordnung. */
  deletionCounts(dossierId: string): { others: number; assignedSessions: number } {
    return this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM dossier_people
            WHERE dossier_id = @dossierId AND is_owner = 0) AS others,
           (SELECT COUNT(DISTINCT s.id)
            FROM session_speakers sp
            JOIN sessions s ON s.id = sp.session_id AND s.deleting_at IS NULL
            WHERE sp.dossier_id = @dossierId) AS assignedSessions`
      )
      .get({ dossierId }) as { others: number; assignedSessions: number }
  }

  find(personId: string): DossierPerson | null {
    const row = this.db.prepare(`${PERSON_SELECT} WHERE p.id = ?`).get(personId) as
      | PersonRow
      | undefined
    return row ? rowToPerson(row) : null
  }

  insert(row: {
    id: string
    dossierId: string
    role: string
    number: number
    createdAt: string
  }): void {
    this.db
      .prepare(
        `INSERT INTO dossier_people (id, dossier_id, role, number, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(row.id, row.dossierId, row.role, row.number, row.createdAt)
  }

  setRole(personId: string, role: string, number: number): void {
    this.db
      .prepare('UPDATE dossier_people SET role = ?, number = ? WHERE id = ?')
      .run(role, number, personId)
  }

  /** Zuordnungen und gemerkte Nummern gehen per ON DELETE CASCADE mit. */
  delete(personId: string): void {
    this.db.prepare('DELETE FROM dossier_people WHERE id = ?').run(personId)
  }

  /** null, wenn es das Dossier nicht gibt. */
  roleSalt(dossierId: string): string | null {
    const row = this.db.prepare('SELECT role_salt FROM dossiers WHERE id = ?').get(dossierId) as
      | { role_salt: string }
      | undefined
    return row?.role_salt ?? null
  }

  /** Höchste je vergebene Nummer der Rolle, 0 ohne Eintrag. */
  lastNumber(dossierId: string, roleKey: string): number {
    const row = this.db
      .prepare(
        'SELECT last_number FROM dossier_role_counters WHERE dossier_id = ? AND role_key = ?'
      )
      .get(dossierId, roleKey) as { last_number: number } | undefined
    return row?.last_number ?? 0
  }

  setLastNumber(dossierId: string, roleKey: string, n: number): void {
    this.db
      .prepare(
        `INSERT INTO dossier_role_counters (dossier_id, role_key, last_number) VALUES (?, ?, ?)
         ON CONFLICT (dossier_id, role_key) DO UPDATE SET last_number = excluded.last_number`
      )
      .run(dossierId, roleKey, n)
  }

  /** Nummer, die diese Person unter der Rolle schon einmal trug. */
  ownNumber(personId: string, roleKey: string): number | null {
    const row = this.db
      .prepare('SELECT number FROM person_role_numbers WHERE person_id = ? AND role_key = ?')
      .get(personId, roleKey) as { number: number } | undefined
    return row?.number ?? null
  }

  rememberNumber(personId: string, roleKey: string, n: number): void {
    this.db
      .prepare(
        `INSERT INTO person_role_numbers (person_id, role_key, number) VALUES (?, ?, ?)
         ON CONFLICT (person_id, role_key) DO UPDATE SET number = excluded.number`
      )
      .run(personId, roleKey, n)
  }

  /** Alle verwendeten Rollen über alle Dossiers, jede Schreibweise einmal. */
  allRoles(): string[] {
    return this.db
      .prepare('SELECT DISTINCT role FROM dossier_people ORDER BY role')
      .pluck()
      .all() as string[]
  }
}
