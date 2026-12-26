import type Database from 'better-sqlite3'
import type { SessionType } from '../../../shared/types'
import { SEARCH_SORT_DAY, SEARCH_VISIBLE_SESSION } from './SearchIndexRepository'

/**
 * Alles, was eine KI-Anwendung aus der Datenbank lesen kann (#261). Das Recht
 * steckt in jeder Abfrage (`ai_connection_dossiers.connection_id`). Wählt nie
 * title_plain, summary_plain, error_message, Namen, Geburtsdatum oder Notiz.
 */

export interface AiEntryRow {
  id: string
  type: SessionType
  title: string
  titleReplaced: boolean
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

type EntryRow = Omit<AiEntryRow, 'titleReplaced' | 'dayIsImport'> & {
  titleReplaced: number
  dayIsImport: number
}

/** Dossiers, die diese Verbindung lesen darf; `d` ist das Dossier. */
const READABLE = `ai_connection_dossiers a
  JOIN dossiers d ON d.id = a.dossier_id AND d.public_id <> ''`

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

  /** null: Dossier unbekannt oder nicht lesbar. Älteste zuerst. */
  entryIds(connectionId: string, publicId: string): string[] | null {
    const dossier = this.db
      .prepare(`SELECT d.id FROM ${READABLE} WHERE a.connection_id = ? AND d.public_id = ?`)
      .get(connectionId, publicId) as { id: string } | undefined
    if (!dossier) return null
    const rows = this.db
      .prepare(
        `SELECT s.id, ${SEARCH_SORT_DAY} AS sort_day
         FROM ai_connection_dossiers a
         JOIN session_dossiers sd ON sd.dossier_id = a.dossier_id
         JOIN sessions s ON s.id = sd.session_id
         WHERE a.connection_id = ? AND a.dossier_id = ? AND ${SEARCH_VISIBLE_SESSION}
         ORDER BY sort_day ASC, (s.type = 'pdf') DESC, s.created_at ASC, s.id ASC`
      )
      .all(connectionId, dossier.id) as { id: string }[]
    return rows.map((row) => row.id)
  }

  entry(connectionId: string, entryId: string): AiEntryRow | null {
    const row = this.db
      .prepare(
        `SELECT s.id, s.type, s.title, s.title_replaced AS titleReplaced, s.summary,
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
    return { ...row, titleReplaced: row.titleReplaced === 1, dayIsImport: row.dayIsImport === 1 }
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
