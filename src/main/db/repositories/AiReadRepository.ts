import type Database from 'better-sqlite3'
import type { SessionType } from '../../../shared/types'
import { SEARCH_SORT_DAY, SEARCH_VISIBLE_SESSION } from './SearchIndexRepository'

/**
 * Alles, was eine KI-Anwendung aus der Datenbank lesen kann (#261). Das Recht
 * steckt in jeder Abfrage (`ai_connection_dossiers.connection_id`). Wählt nie
 * title, title_plain, summary_plain, error_message, Namen, Geburtsdatum oder Notiz.
 */

export interface AiEntryRow {
  id: string
  type: SessionType
  summary: string | null
  anonymizedPath: string | null
  /** Roh: AiReadService verweigert bei kaputtem JSON. */
  entityMapJson: string | null
  titleSnapshotJson: string | null
  summarySnapshotJson: string | null
  sortDay: string
  /** PDF ohne Dokumentdatum: sortDay ist der Tag des Imports. */
  dayIsImport: boolean
}

type EntryRow = Omit<AiEntryRow, 'dayIsImport'> & {
  dayIsImport: number
}

/** Dossiers, die diese Verbindung lesen darf; `d` ist das Dossier. */
const READABLE = `ai_connection_dossiers a
  JOIN dossiers d ON d.id = a.dossier_id AND d.public_id <> ''`

/** Ziel von `noteIds` mit internen IDs. */
export type AiNoteTarget = { sessionId: string } | { dossierId: string }

export class AiReadRepository {
  constructor(private db: Database.Database) {}

  masterData(
    connectionId: string,
    publicId: string
  ): { diagnoses: string; medication: string } | null {
    const row = this.db
      .prepare(
        `SELECT d.diagnoses, d.medication FROM ${READABLE}
         WHERE a.connection_id = ? AND d.public_id = ?`
      )
      .get(connectionId, publicId) as { diagnoses: string; medication: string } | undefined
    return row ?? null
  }

  /** null: unbekannt oder nicht lesbar, ohne Unterschied. */
  dossier(connectionId: string, publicId: string): { id: string; canWrite: boolean } | null {
    const row = this.db
      .prepare(
        `SELECT d.id, a.can_write AS canWrite FROM ${READABLE}
         WHERE a.connection_id = ? AND d.public_id = ?`
      )
      .get(connectionId, publicId) as { id: string; canWrite: number } | undefined
    return row ? { id: row.id, canWrite: row.canWrite === 1 } : null
  }

  /**
   * Älteste zuerst. Mit `publicId` die Einträge dieses Dossiers, null: unbekannt
   * oder nicht lesbar. Ohne (null) die aller lesbaren Dossiers, jeder einmal.
   */
  entryIds(connectionId: string, publicId: string | null): string[] | null {
    let dossierId: string | null = null
    if (publicId !== null) {
      const dossier = this.dossier(connectionId, publicId)
      if (!dossier) return null
      dossierId = dossier.id
    }
    const rows = this.db
      .prepare(
        `SELECT s.id, ${SEARCH_SORT_DAY} AS sort_day
         FROM ${READABLE}
         JOIN session_dossiers sd ON sd.dossier_id = a.dossier_id
         JOIN sessions s ON s.id = sd.session_id
         WHERE a.connection_id = @connectionId
           AND (@dossierId IS NULL OR a.dossier_id = @dossierId)
           AND ${SEARCH_VISIBLE_SESSION}
         GROUP BY s.id
         ORDER BY sort_day ASC, (s.type = 'pdf') DESC, s.created_at ASC, s.id ASC`
      )
      .all({ connectionId, dossierId }) as { id: string }[]
    return rows.map((row) => row.id)
  }

  entry(connectionId: string, entryId: string): AiEntryRow | null {
    const row = this.db
      .prepare(
        `SELECT s.id, s.type, s.summary,
           s.anonymized_path AS anonymizedPath, s.entity_map AS entityMapJson,
           s.title_entity_snapshot AS titleSnapshotJson,
           s.summary_entity_snapshot AS summarySnapshotJson,
           ${SEARCH_SORT_DAY} AS sortDay,
           (s.type = 'pdf' AND s.document_date IS NULL) AS dayIsImport
         FROM sessions s
         WHERE s.id = ? AND ${SEARCH_VISIBLE_SESSION} AND EXISTS (
           SELECT 1 FROM ${READABLE}
           JOIN session_dossiers sd ON sd.dossier_id = a.dossier_id
           WHERE sd.session_id = s.id AND a.connection_id = ?)`
      )
      .get(entryId, connectionId) as EntryRow | undefined
    if (!row) return null
    return { ...row, dayIsImport: row.dayIsImport === 1 }
  }

  /**
   * Notizen zu einem Ziel, neueste zuerst (#265): nur solche mit mindestens
   * einem Patientendossier, die diese Verbindung ALLE lesen darf, und mit Text.
   * Zu einem Eintrag gehören die Notizen, die aus ihm entstanden sind.
   */
  noteIds(connectionId: string, target: AiNoteTarget): string[] {
    const [match, id] =
      'sessionId' in target
        ? [
            'note_sources t WHERE t.note_id = n.id AND t.session_id = @id AND t.origin = 1',
            target.sessionId
          ]
        : ['note_dossiers t WHERE t.note_id = n.id AND t.dossier_id = @id', target.dossierId]
    const rows = this.db
      .prepare(
        `SELECT n.id FROM notes n
         WHERE trim(n.text, ' ' || char(9, 10, 13)) <> ''
           AND EXISTS (SELECT 1 FROM ${match})
           AND EXISTS (SELECT 1 FROM note_dossiers l WHERE l.note_id = n.id)
           AND NOT EXISTS (SELECT 1 FROM note_dossiers l WHERE l.note_id = n.id
             AND NOT EXISTS (SELECT 1 FROM ${READABLE}
               WHERE a.connection_id = @connectionId AND a.dossier_id = l.dossier_id))
         ORDER BY n.created_at DESC, n.id DESC`
      )
      .all({ connectionId, id }) as { id: string }[]
    return rows.map((row) => row.id)
  }

  /** Ohne Rechteprüfung: nur für IDs aus `noteIds` aufrufen. */
  note(id: string): { text: string; day: string; entryIds: string[]; publicIds: string[] } {
    const note = this.db
      .prepare(`SELECT text, date(created_at, 'localtime') AS day FROM notes WHERE id = ?`)
      .get(id) as { text: string; day: string }
    const entryIds = this.db
      .prepare('SELECT session_id FROM note_sources WHERE note_id = ? AND origin = 1')
      .pluck()
      .all(id) as string[]
    const publicIds = this.db
      .prepare(
        `SELECT d.public_id FROM note_dossiers nd JOIN dossiers d ON d.id = nd.dossier_id
         WHERE nd.note_id = ? ORDER BY d.public_id`
      )
      .pluck()
      .all(id) as string[]
    return { ...note, entryIds, publicIds }
  }

  /** Dossiers des Eintrags, die diese Verbindung schreiben darf (#263, #264). */
  writableDossierIds(connectionId: string, entryId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT d.id FROM ${READABLE}
         JOIN session_dossiers sd ON sd.dossier_id = a.dossier_id
         WHERE a.connection_id = ? AND sd.session_id = ? AND a.can_write = 1`
      )
      .all(connectionId, entryId) as { id: string }[]
    return rows.map((row) => row.id)
  }

  /** Titel und Zusammenfassung werden noch erstellt und überschrieben die Änderung. */
  isSummarizing(entryId: string): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM task_queue
           WHERE session_id = ? AND type = 'summarization' AND status IN ('pending', 'running')
           LIMIT 1`
        )
        .get(entryId) !== undefined
    )
  }

  /** Nur lesbare Dossiers des Eintrags. */
  readableDossiers(connectionId: string, entryId: string): { id: string; publicId: string }[] {
    return this.db
      .prepare(
        `SELECT d.id, d.public_id AS publicId
         FROM ${READABLE}
         JOIN session_dossiers sd ON sd.dossier_id = a.dossier_id
         WHERE a.connection_id = ? AND sd.session_id = ?
         ORDER BY d.public_id`
      )
      .all(connectionId, entryId) as { id: string; publicId: string }[]
  }
}
