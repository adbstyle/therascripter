import type Database from 'better-sqlite3'
import type { DossierRef } from '../../../shared/types/Dossier'
import { indexNote } from '../../search/noteIndex'

export interface NoteRow {
  id: string
  text: string
  rev: number
  createdAt: string
  updatedAt: string
  sortDay: string
}

const COLUMNS = `n.id, n.text, n.rev, n.created_at AS createdAt, n.updated_at AS updatedAt,
  date(n.created_at, 'localtime') AS sortDay`

/** Nie beschrieben: angelegt und so belassen. */
const UNTOUCHED = `text = '' AND rev = 1`

interface RefRow {
  note_id: string
  id: string
  first_name: string
  last_name: string
  public_id: string
  birth_date: string | null
}

/**
 * Notizen (#265). Ohne Rechte: was eine KI-Anwendung lesen darf, steht in
 * `AiReadRepository`. Quellen (`note_sources`) dienen der Schwärzung; wer eine
 * Zuordnung entfernt, ruft vorher die passende `keep…`-Methode.
 */
export class NoteRepository {
  constructor(private db: Database.Database) {}

  insert(id: string, text: string, dossierIds: string[], sourceIds: string[] = []): void {
    const now = new Date().toISOString()
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO notes (id, text, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run(id, text, now, now)
      for (const dossierId of dossierIds) this.assign(id, dossierId)
      const source = this.db.prepare(
        'INSERT OR IGNORE INTO note_sources (note_id, session_id, origin) VALUES (?, ?, 1)'
      )
      for (const sessionId of sourceIds) source.run(id, sessionId)
      indexNote(this.db, id)
    })()
  }

  find(id: string): NoteRow | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM notes n WHERE n.id = ?`).get(id) as
      | NoteRow
      | undefined
    return row ?? null
  }

  /** Neueste zuerst. */
  list(dossierId?: string): NoteRow[] {
    return this.db
      .prepare(
        `SELECT ${COLUMNS} FROM notes n
         WHERE @dossierId IS NULL OR EXISTS
           (SELECT 1 FROM note_dossiers nd WHERE nd.note_id = n.id AND nd.dossier_id = @dossierId)
         ORDER BY n.created_at DESC, n.id DESC`
      )
      .all({ dossierId: dossierId ?? null }) as NoteRow[]
  }

  /** Dossiers mehrerer Notizen in einer Abfrage, alphabetisch. */
  dossiersFor(noteIds: readonly string[]): Map<string, DossierRef[]> {
    const rows = this.db
      .prepare(
        `SELECT nd.note_id, d.id, d.first_name, d.last_name, d.public_id, d.birth_date
         FROM note_dossiers nd JOIN dossiers d ON d.id = nd.dossier_id
         WHERE nd.note_id IN (SELECT value FROM json_each(?))
         ORDER BY d.last_name_norm, d.first_name_norm, d.id`
      )
      .all(JSON.stringify(noteIds)) as RefRow[]
    const result = new Map<string, DossierRef[]>()
    for (const row of rows) {
      const list = result.get(row.note_id) ?? []
      list.push({
        id: row.id,
        firstName: row.first_name,
        lastName: row.last_name,
        publicId: row.public_id,
        birthDate: row.birth_date
      })
      result.set(row.note_id, list)
    }
    return result
  }

  updateText(id: string, text: string): void {
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE notes SET text = ?, rev = rev + 1, updated_at = ? WHERE id = ?')
        .run(text, new Date().toISOString(), id)
      indexNote(this.db, id)
    })()
  }

  /** true, wenn die Zuordnung neu ist. */
  assign(noteId: string, dossierId: string): boolean {
    return (
      this.db
        .prepare(
          'INSERT OR IGNORE INTO note_dossiers (note_id, dossier_id, assigned_at) VALUES (?, ?, ?)'
        )
        .run(noteId, dossierId, new Date().toISOString()).changes > 0
    )
  }

  /** Das Dossier bleibt gemerkt: Name und Geburtsdatum schwärzen weiter. */
  unassign(noteId: string, dossierId: string): boolean {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO note_former_dossiers (note_id, dossier_id)
         SELECT note_id, dossier_id FROM note_dossiers WHERE note_id = ? AND dossier_id = ?`
      )
      .run(noteId, dossierId)
    return (
      this.db
        .prepare('DELETE FROM note_dossiers WHERE note_id = ? AND dossier_id = ?')
        .run(noteId, dossierId).changes > 0
    )
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM notes WHERE id = ?').run(id).changes > 0
  }

  deleteIfUntouched(id: string): boolean {
    return this.db.prepare(`DELETE FROM notes WHERE id = ? AND ${UNTOUCHED}`).run(id).changes > 0
  }

  /** Beim Start: Reste nie beschriebener Notizen. */
  deleteAllUntouched(): void {
    this.db.prepare(`DELETE FROM notes WHERE ${UNTOUCHED}`).run()
  }

  /** Vor dem Lösen einer Sitzung: die Notizen des Dossiers behalten sie als Quelle. */
  keepSessionAsSource(sessionId: string, dossierId: string): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO note_sources (note_id, session_id, origin)
         SELECT nd.note_id, sd.session_id, 0
         FROM note_dossiers nd JOIN session_dossiers sd ON sd.dossier_id = nd.dossier_id
         WHERE nd.dossier_id = ? AND sd.session_id = ?`
      )
      .run(dossierId, sessionId)
  }

  /**
   * Vor dem Lösen einer Notiz (`noteId`) oder dem Löschen des Dossiers (alle):
   * die Einträge des Dossiers bleiben Quellen der Schwärzung.
   */
  keepDossierAsSource(dossierId: string, noteId: string | null = null): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO note_sources (note_id, session_id, origin)
         SELECT nd.note_id, sd.session_id, 0
         FROM note_dossiers nd JOIN session_dossiers sd ON sd.dossier_id = nd.dossier_id
         WHERE nd.dossier_id = @dossierId AND (@noteId IS NULL OR nd.note_id = @noteId)`
      )
      .run({ dossierId, noteId })
  }

  /** Notizen des Dossiers: nur ihm zugeordnet bzw. auch anderen. */
  dossierScope(dossierId: string): { exclusive: string[]; shared: string[] } {
    const rows = this.db
      .prepare(
        `SELECT nd.note_id AS id, EXISTS (SELECT 1 FROM note_dossiers o
             WHERE o.note_id = nd.note_id AND o.dossier_id <> nd.dossier_id) AS shared
         FROM note_dossiers nd WHERE nd.dossier_id = ? ORDER BY nd.note_id`
      )
      .all(dossierId) as { id: string; shared: number }[]
    return {
      exclusive: rows.filter((row) => !row.shared).map((row) => row.id),
      shared: rows.filter((row) => row.shared).map((row) => row.id)
    }
  }

  countFromSession(sessionId: string): number {
    return this.db
      .prepare('SELECT COUNT(*) FROM note_sources WHERE session_id = ? AND origin = 1')
      .pluck()
      .get(sessionId) as number
  }

  dossierExists(dossierId: string): boolean {
    return this.db.prepare('SELECT 1 FROM dossiers WHERE id = ?').get(dossierId) !== undefined
  }
}
