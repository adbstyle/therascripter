import type Database from 'better-sqlite3'
import type { SessionType } from '../../../shared/types'
import type { LiteratureBuildError, LiteratureFormat } from '../../../shared/types/Literature'
import { SEARCH_SORT_DAY, SEARCH_VISIBLE_SESSION } from './SearchIndexRepository'

/**
 * Alles, was eine KI-Anwendung aus der Datenbank lesen kann (#261). Das Recht
 * steckt in jeder Abfrage (`ai_connection_dossiers.connection_id`). Wählt nie
 * title, title_plain, summary_plain, error_message, Namen, Geburtsdatum oder Notiz.
 * Fachliteratur (#284) ist die Ausnahme: Titel und Autor eines Werks gehen
 * hinaus, ihr Dateiname und ihre Originaldatei nie.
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

/** Ein verknüpftes Werk, wie eine KI-Anwendung davon erfahren darf. */
export interface AiWorkRow {
  id: string
  title: string
  author: string
  year: number | null
  /** Nur zum Zusammensetzen des Texts; geht nie hinaus. */
  format: LiteratureFormat
  textGen: number
  wordCount: number
  textlessCount: number
  failedCount: number
  building: boolean
  buildError: LiteratureBuildError | null
  /** Lesezeichen eines PDF aus dem Bestand sind noch nicht gelesen (#303). */
  tocPending: boolean
}

/** Dossiers, die diese Verbindung lesen darf; `d` ist das Dossier. */
const READABLE = `ai_connection_dossiers a
  JOIN dossiers d ON d.id = a.dossier_id AND d.public_id <> ''`

const NOTE_HAS_TEXT = `trim(n.text, ' ' || char(9, 10, 13)) <> ''`
/** Vom User Geschriebenes erst nach der Pseudonymisierung (#265 AK 10). */
const NOTE_FOR_AI = `${NOTE_HAS_TEXT} AND n.unchecked = 0`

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
   * Notizen eines Patientendossiers, neueste zuerst (#265): nur solche, deren
   * Patientendossiers diese Verbindung ALLE lesen darf, mit Text und ohne
   * noch nicht pseudonymisierten Text des Users.
   */
  noteIds(connectionId: string, dossierId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT n.id FROM notes n
         JOIN note_dossiers t ON t.note_id = n.id AND t.dossier_id = @dossierId
         WHERE ${NOTE_FOR_AI}
           AND NOT EXISTS (SELECT 1 FROM note_dossiers l WHERE l.note_id = n.id
             AND NOT EXISTS (SELECT 1 FROM ${READABLE}
               WHERE a.connection_id = @connectionId AND a.dossier_id = l.dossier_id))
         ORDER BY n.created_at DESC, n.id DESC`
      )
      .all({ connectionId, dossierId }) as { id: string }[]
    return rows.map((row) => row.id)
  }

  /**
   * Rechte an einer Notiz (#265 AK 9-11): lesbar nur mit mindestens einem
   * Patientendossier und Leserecht auf ALLE, änderbar nur mit Schreibrecht auf
   * alle. null: unbekannt, leer, nicht pseudonymisiert oder nicht lesbar, ohne
   * Unterschied.
   */
  noteAccess(connectionId: string, noteId: string): { canWrite: boolean } | null {
    const rights = this.db
      .prepare(
        `SELECT (SELECT a.can_write FROM ${READABLE}
             WHERE a.connection_id = @connectionId AND a.dossier_id = l.dossier_id) AS canWrite
         FROM notes n JOIN note_dossiers l ON l.note_id = n.id
         WHERE n.id = @noteId AND ${NOTE_FOR_AI}`
      )
      .pluck()
      .all({ connectionId, noteId }) as (number | null)[]
    if (rights.length === 0 || rights.includes(null)) return null
    return { canWrite: rights.every((right) => right === 1) }
  }

  /**
   * Ohne Rechteprüfung: nur nach `noteIds` oder `noteAccess` aufrufen.
   * `text`: mit Platzhaltern, wo die Notiz welche hat; noch ungeschwärzt.
   */
  note(id: string): { text: string; rev: number; day: string; publicIds: string[] } {
    const note = this.db
      .prepare(
        `SELECT COALESCE(pseudo_text, text) AS text, rev, date(created_at, 'localtime') AS day
         FROM notes WHERE id = ?`
      )
      .get(id) as { text: string; rev: number; day: string }
    const publicIds = this.db
      .prepare(
        `SELECT d.public_id FROM note_dossiers nd JOIN dossiers d ON d.id = nd.dossier_id
         WHERE nd.note_id = ? ORDER BY d.public_id`
      )
      .pluck()
      .all(id) as string[]
    return { ...note, publicIds }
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

  /**
   * Werke, die mit einem lesbaren Dossier oder dessen Einträgen verknüpft sind,
   * älteste zuerst. Mit `publicId` nur die dieses Dossiers, null: unbekannt
   * oder nicht lesbar.
   */
  workIds(connectionId: string, publicId: string | null): string[] | null {
    let dossierId: string | null = null
    if (publicId !== null) {
      const dossier = this.dossier(connectionId, publicId)
      if (!dossier) return null
      dossierId = dossier.id
    }
    return this.db
      .prepare(
        `SELECT w.id FROM literature_works w
         WHERE w.deleting_at IS NULL AND w.id IN (
           SELECT l.work_id FROM ${READABLE}
           JOIN literature_in_dossiers l ON l.dossier_id = a.dossier_id
           WHERE a.connection_id = @connectionId
             AND (@dossierId IS NULL OR a.dossier_id = @dossierId))
         ORDER BY w.created_at, w.id`
      )
      .pluck()
      .all({ connectionId, dossierId }) as string[]
  }

  /** null: unbekannt, entfernt oder nicht lesbar, ohne Unterschied. */
  work(connectionId: string, workId: string): AiWorkRow | null {
    const row = this.db
      .prepare(
        `SELECT w.id, w.title, w.author, w.year, w.format, w.text_gen AS textGen,
           w.word_count AS wordCount, w.textless_count AS textlessCount,
           w.failed_count AS failedCount, w.build_gen IS NOT NULL AS building,
           w.build_error AS buildError, w.toc_attempts_left > 0 AS tocPending
         FROM literature_works w
         WHERE w.id = ? AND w.deleting_at IS NULL AND EXISTS (
           SELECT 1 FROM ${READABLE}
           JOIN literature_in_dossiers l ON l.dossier_id = a.dossier_id
           WHERE a.connection_id = ? AND l.work_id = w.id)`
      )
      .get(workId, connectionId) as
      | (Omit<AiWorkRow, 'building' | 'tocPending'> & { building: number; tocPending: number })
      | undefined
    return row ? { ...row, building: row.building === 1, tocPending: row.tocPending === 1 } : null
  }

  /**
   * Nur nach `dossier()`: wie die Werke mit DIESEM Dossier verknüpft sind.
   * `entryId` null: direkt. Ein Eintrag, den eine KI-Anwendung nicht lesen
   * kann, wird nicht genannt.
   */
  workOrigins(dossierId: string, workIds: string[]): { workId: string; entryId: string | null }[] {
    return this.db
      .prepare(
        `SELECT l.work_id AS workId, l.session_id AS entryId
         FROM literature_in_dossiers l
         LEFT JOIN sessions s ON s.id = l.session_id
         WHERE l.dossier_id = ? AND l.work_id IN (SELECT value FROM json_each(?))
           AND (l.session_id IS NULL OR (${SEARCH_VISIBLE_SESSION}))
         ORDER BY l.work_id, l.session_id`
      )
      .all(dossierId, JSON.stringify(workIds)) as { workId: string; entryId: string | null }[]
  }
}
