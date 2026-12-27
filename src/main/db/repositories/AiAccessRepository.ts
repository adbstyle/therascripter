import type Database from 'better-sqlite3'
import type { AiAccessObjects, AiAccessPage } from '../../../shared/types/AiAccess'
import { SEARCH_SORT_DAY } from './SearchIndexRepository'

export const ACCESSES_PER_PAGE = 50

interface AccessRow {
  id: number
  at: string
  tool: string
  changed: number
  objects: string
}

/**
 * Zugriffsprotokoll der KI-Verbindungen (#266). Gespeichert werden nur IDs;
 * Titel und Namen löst jedes Laden neu auf. Zeilen verschwinden nur mit ihrer
 * Verbindung (Cascade).
 */
export class AiAccessRepository {
  constructor(private db: Database.Database) {}

  add(connectionId: string, tool: string, objects: AiAccessObjects, changed: boolean): number {
    const stored = Object.fromEntries(
      Object.entries(objects)
        .filter(([, ids]) => ids.length > 0)
        .map(([key, ids]) => [key, [...new Set<string>(ids)]])
    )
    const result = this.db
      .prepare(
        'INSERT INTO ai_accesses (connection_id, at, tool, changed, objects) VALUES (?, ?, ?, ?, ?)'
      )
      .run(connectionId, new Date().toISOString(), tool, changed ? 1 : 0, JSON.stringify(stored))
    return Number(result.lastInsertRowid)
  }

  /** Es wurde sicher nichts gespeichert; eine nicht gespeicherte Notiz hat es nie gegeben. */
  markUnchanged(id: number): void {
    this.db
      .prepare(
        `UPDATE ai_accesses SET changed = 0, objects = CASE WHEN tool = 'notiz_ablegen'
           THEN json_remove(objects, '$.notes') ELSE objects END WHERE id = ?`
      )
      .run(id)
  }

  /** Neueste zuerst, nach `id` und nie nach `at` (verstellte Uhr, Zeitumstellung). */
  page(connectionId: string, before: number | null): AiAccessPage {
    const rows = this.db
      .prepare(
        `SELECT id, at, tool, changed, objects FROM ai_accesses
         WHERE connection_id = ? AND id < ? ORDER BY id DESC LIMIT ?`
      )
      .all(connectionId, before ?? Number.MAX_SAFE_INTEGER, ACCESSES_PER_PAGE + 1) as AccessRow[]
    const accesses = rows.slice(0, ACCESSES_PER_PAGE).map((row) => ({
      id: row.id,
      at: row.at,
      tool: row.tool,
      changed: row.changed === 1,
      objects: JSON.parse(row.objects) as AiAccessObjects
    }))
    const ids = (...keys: (keyof AiAccessObjects)[]): string =>
      JSON.stringify([
        ...new Set(accesses.flatMap((access) => keys.flatMap((key) => access.objects[key] ?? [])))
      ])
    return {
      accesses,
      hasOlder: rows.length > ACCESSES_PER_PAGE,
      entries: this.db
        .prepare(
          `SELECT s.id, s.type, s.title, s.title_plain AS titlePlain, ${SEARCH_SORT_DAY} AS day
           FROM sessions s
           WHERE s.id IN (SELECT value FROM json_each(?)) AND s.deleting_at IS NULL`
        )
        .all(ids('entries')) as AiAccessPage['entries'],
      dossiers: this.db
        .prepare(
          `SELECT id, first_name AS firstName, last_name AS lastName, public_id AS publicId,
             birth_date AS birthDate
           FROM dossiers WHERE public_id IN (SELECT value FROM json_each(?))`
        )
        .all(ids('dossiers')) as AiAccessPage['dossiers'],
      notes: this.db
        .prepare(
          `SELECT id, created_at AS createdAt FROM notes
           WHERE id IN (SELECT value FROM json_each(?))`
        )
        .all(ids('notes')) as AiAccessPage['notes'],
      works: this.db
        .prepare(
          `SELECT id, title, author, year FROM literature_works
           WHERE deleting_at IS NULL AND id IN (SELECT value FROM json_each(?))`
        )
        .all(ids('works', 'workInfos')) as AiAccessPage['works']
    }
  }
}
