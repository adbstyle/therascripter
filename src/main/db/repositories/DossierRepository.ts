import type Database from 'better-sqlite3'
import { randomInt } from 'crypto'
import { generateDossierPublicId } from '../../../shared/utils/dossier-id'
import type { Dossier, DossierListItem, DossierRef } from '../../../shared/types/Dossier'
import type { SessionStatus, SessionType } from '../../../shared/types'
import { MAX_DOSSIER_NOTE_LENGTH } from '../../../shared/validation/dossier-schemas'
import { SearchRecentRepository } from './SearchRecentRepository'

interface DossierRow {
  id: string
  first_name: string
  last_name: string
  first_name_norm: string
  last_name_norm: string
  public_id: string
  birth_date: string | null
  diagnoses: string
  medication: string
  note: string
  created_at: string
  updated_at: string
}

type DossierRefRow = Pick<
  DossierRow,
  'id' | 'first_name' | 'last_name' | 'public_id' | 'birth_date'
>

interface DossierListRow extends DossierRefRow {
  created_at: string
  entry_count: number
  last_entry_day: string | null
}

/**
 * Vollständige Zeile, wie sie DossierService schreibt. Die `*Norm`-Felder
 * berechnet ausschliesslich der Service (normalizeDossierKey) — das Repository
 * normalisiert nie selbst.
 */
export interface DossierRecord {
  id: string
  firstName: string
  lastName: string
  firstNameNorm: string
  lastNameNorm: string
  publicId: string
  birthDate: string | null
  diagnoses: string
  medication: string
  note: string
  createdAt: string
  updatedAt: string
  /** Zufallswert für role_key (Migration 022). Bleibt intern: kein Lesen gibt ihn zurück. */
  roleSalt: string
}

/** Spalten-Patch; Namen immer zusammen mit ihrem Norm-Wert. Die Dossier-ID ändert sich nie. */
export interface DossierRecordPatch {
  firstName?: string
  firstNameNorm?: string
  lastName?: string
  lastNameNorm?: string
  birthDate?: string | null
  diagnoses?: string
  medication?: string
  note?: string
}

/** Eine einem Dossier zugeordnete Sitzung samt Anzahl weiterer Dossiers. */
export interface DossierSessionScopeRow {
  id: string
  type: SessionType
  status: SessionStatus
  otherCount: number
  /**
   * 1, wenn für die Suche aufbereitete Texte bestehen oder demnächst entstehen
   * (Abschnitte im Index bzw. Verarbeitung schon einmal abgeschlossen), sonst 0.
   */
  searchable: number
}

const COLUMN_OF: Record<keyof DossierRecordPatch, string> = {
  firstName: 'first_name',
  firstNameNorm: 'first_name_norm',
  lastName: 'last_name',
  lastNameNorm: 'last_name_norm',
  birthDate: 'birth_date',
  diagnoses: 'diagnoses',
  medication: 'medication',
  note: 'note'
}

function rowToDossier(row: DossierRow): Dossier {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    publicId: row.public_id,
    birthDate: row.birth_date,
    diagnoses: row.diagnoses,
    medication: row.medication,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function rowToRef(row: DossierRefRow): DossierRef {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    publicId: row.public_id,
    birthDate: row.birth_date
  }
}

const REF_COLUMNS = 'd.id, d.first_name, d.last_name, d.public_id, d.birth_date'
const NAME_ORDER = 'd.last_name_norm, d.first_name_norm, d.id'

/** Notiz mit der früher vom USER vergebenen ID darunter — Wortlaut wie Migration 023. */
const NOTE_WITH_PREVIOUS_ID = `CASE WHEN note = '' THEN 'Bisherige Dossier-ID: ' || external_id
  ELSE note || char(10) || char(10) || 'Bisherige Dossier-ID: ' || external_id END`

export class DossierRepository {
  constructor(private db: Database.Database) {}

  create(record: DossierRecord): Dossier {
    this.db
      .prepare(
        `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
           public_id, birth_date, diagnoses, medication, note,
           created_at, updated_at, role_salt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.firstName,
        record.lastName,
        record.firstNameNorm,
        record.lastNameNorm,
        record.publicId,
        record.birthDate,
        record.diagnoses,
        record.medication,
        record.note,
        record.createdAt,
        record.updatedAt,
        record.roleSalt
      )
    return this.findById(record.id)!
  }

  /**
   * Neue Dossier-ID (#260 PC 3). Sie ist damit für immer vergeben, auch nach dem
   * Löschen des Dossiers. In derselben Transaktion verwenden, die sie speichert.
   */
  issuePublicId(randomIndex: (max: number) => number = (max) => randomInt(max)): string {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO issued_dossier_ids (public_id) VALUES (?)'
    )
    for (;;) {
      const publicId = generateDossierPublicId(randomIndex)
      if (insert.run(publicId).changes > 0) return publicId
    }
  }

  /**
   * Beim Start: Dossiers ohne Dossier-ID bekommen eine (Bestand nach Migration
   * 023 bzw. von einer älteren App-Version angelegt), eine dort erfasste eigene
   * ID wandert in die Notiz (#260 PC 4). Fehlt nichts, wird nichts geschrieben.
   * Passt die ID nicht mehr in die Notiz, bleibt sie in ihrer Spalte.
   * Letzte Suchanfragen mit einer übernommenen ID gehen wie in Migration 023.
   */
  repairPublicIds(): void {
    this.db.transaction(() => {
      const moved = this.db
        .prepare(
          `SELECT external_id FROM dossiers
           WHERE external_id IS NOT NULL AND length(${NOTE_WITH_PREVIOUS_ID}) <= ?`
        )
        .pluck()
        .all(MAX_DOSSIER_NOTE_LENGTH) as string[]
      new SearchRecentRepository(this.db).forgetContaining([], moved)
      this.db
        .prepare(
          `UPDATE dossiers SET note = ${NOTE_WITH_PREVIOUS_ID},
             external_id = NULL, external_id_norm = NULL
           WHERE external_id IS NOT NULL AND length(${NOTE_WITH_PREVIOUS_ID}) <= ?`
        )
        .run(MAX_DOSSIER_NOTE_LENGTH)
      const missing = this.db
        .prepare(`SELECT id FROM dossiers WHERE public_id = ''`)
        .pluck()
        .all() as string[]
      const set = this.db.prepare('UPDATE dossiers SET public_id = ? WHERE id = ?')
      for (const id of missing) set.run(this.issuePublicId(), id)
    })()
  }

  findById(id: string): Dossier | null {
    const row = this.db.prepare('SELECT * FROM dossiers WHERE id = ?').get(id) as
      | DossierRow
      | undefined
    return row ? rowToDossier(row) : null
  }

  findRefById(id: string): DossierRef | null {
    const row = this.db.prepare(`SELECT ${REF_COLUMNS} FROM dossiers d WHERE d.id = ?`).get(id) as
      | DossierRefRow
      | undefined
    return row ? rowToRef(row) : null
  }

  /** Schreibt nur die übergebenen Spalten (Autosave pro Feld) und setzt updated_at. */
  update(id: string, patch: DossierRecordPatch, updatedAt: string): Dossier | null {
    const sets: string[] = []
    const values: unknown[] = []
    for (const key of Object.keys(COLUMN_OF) as (keyof DossierRecordPatch)[]) {
      if (patch[key] === undefined) continue
      sets.push(`${COLUMN_OF[key]} = ?`)
      values.push(patch[key])
    }
    sets.push('updated_at = ?')
    values.push(updatedAt, id)
    const result = this.db
      .prepare(`UPDATE dossiers SET ${sets.join(', ')} WHERE id = ?`)
      .run(...values)
    return result.changes > 0 ? this.findById(id) : null
  }

  /** Zuordnungen und «Zuletzt»-Einträge gehen per ON DELETE CASCADE mit. */
  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM dossiers WHERE id = ?').run(id).changes > 0
  }

  findSameName(firstNameNorm: string, lastNameNorm: string, excludeId?: string): DossierRef[] {
    const rows = this.db
      .prepare(
        `SELECT ${REF_COLUMNS} FROM dossiers d
         WHERE d.last_name_norm = ? AND d.first_name_norm = ? AND d.id IS NOT ?
         ORDER BY ${NAME_ORDER}`
      )
      .all(lastNameNorm, firstNameNorm, excludeId ?? null) as DossierRefRow[]
    return rows.map(rowToRef)
  }

  /**
   * Übersicht (#204 AK 12/15): alphabetisch nach Nachname, dann Vorname (ä wie
   * ae, konsistent zur Gleichheitsregel), mit Anzahl und Tag des jüngsten
   * Eintrags. Notizen zählen mit (#265), Sitzungen im Löschen (deleting_at) nicht. Der Tag eines
   * PDFs ist sein Dokumentdatum, sonst der lokale Tag des Imports.
   */
  listSummaries(): DossierListItem[] {
    const rows = this.db
      .prepare(
        `SELECT ${REF_COLUMNS}, d.created_at,
                COUNT(e.day) AS entry_count,
                MAX(e.day) AS last_entry_day
         FROM dossiers d
         LEFT JOIN (
           SELECT sd.dossier_id,
                  CASE WHEN s.type = 'pdf'
                       THEN COALESCE(s.document_date, date(s.created_at, 'localtime'))
                       ELSE date(s.created_at, 'localtime') END AS day
           FROM session_dossiers sd
           JOIN sessions s ON s.id = sd.session_id AND s.deleting_at IS NULL
           UNION ALL
           SELECT nd.dossier_id, date(n.created_at, 'localtime')
           FROM note_dossiers nd JOIN notes n ON n.id = nd.note_id
         ) e ON e.dossier_id = d.id
         GROUP BY d.id
         ORDER BY ${NAME_ORDER}`
      )
      .all() as DossierListRow[]
    return rows.map((row) => ({
      ...rowToRef(row),
      entryCount: row.entry_count,
      lastEntryDay: row.last_entry_day,
      createdAt: row.created_at
    }))
  }

  /** Alle zugeordneten Sitzungen (ohne solche im Löschen) mit Anzahl weiterer Dossiers. */
  findSessionScope(dossierId: string): DossierSessionScopeRow[] {
    return this.db
      .prepare(
        `SELECT s.id, s.type, s.status,
                (SELECT COUNT(*) FROM session_dossiers o
                 WHERE o.session_id = s.id AND o.dossier_id <> sd.dossier_id) AS otherCount,
                CASE WHEN s.review_at IS NOT NULL
                       OR EXISTS (SELECT 1 FROM search_chunks c WHERE c.session_id = s.id)
                     THEN 1 ELSE 0 END AS searchable
         FROM session_dossiers sd
         JOIN sessions s ON s.id = sd.session_id
         WHERE sd.dossier_id = ? AND s.deleting_at IS NULL
         ORDER BY s.id`
      )
      .all(dossierId) as DossierSessionScopeRow[]
  }

  /** Andere Dossiers, mit denen dieses Dossier Sitzungen teilt. */
  findDossiersSharingEntries(dossierId: string): DossierRef[] {
    const rows = this.db
      .prepare(
        `SELECT ${REF_COLUMNS} FROM dossiers d
         WHERE d.id <> @dossierId AND d.id IN (
           SELECT o.dossier_id
           FROM session_dossiers sd
           JOIN sessions s ON s.id = sd.session_id AND s.deleting_at IS NULL
           JOIN session_dossiers o ON o.session_id = sd.session_id
           WHERE sd.dossier_id = @dossierId
           UNION
           SELECT o.dossier_id
           FROM note_dossiers nd JOIN note_dossiers o ON o.note_id = nd.note_id
           WHERE nd.dossier_id = @dossierId)
         ORDER BY ${NAME_ORDER}`
      )
      .all({ dossierId }) as DossierRefRow[]
    return rows.map(rowToRef)
  }
}
