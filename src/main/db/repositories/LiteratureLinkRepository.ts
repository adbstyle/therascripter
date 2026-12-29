import type Database from 'better-sqlite3'
import type { DossierRef } from '../../../shared/types/Dossier'
import type {
  LiteratureLinkedEntry,
  LiteratureLinkTarget,
  LiteratureRef
} from '../../../shared/types/Literature'
import { SORT_DAY } from './SessionDossierRepository'

const TABLES = {
  dossier: { links: 'literature_dossiers', column: 'dossier_id' },
  session: { links: 'literature_sessions', column: 'session_id' }
} as const

type RefRow = LiteratureRef & { sessionId: string }
type DossierRow = DossierRef & { workId: string }
type EntryRow = Omit<LiteratureLinkedEntry, 'titlePlain'> & {
  workId: string
  titlePlain: string | null
}

function group<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/**
 * Links between works and Patientendossiers, Sitzungen and PDF-Dokumente
 * (#279). Works marked for deletion have no links anymore; entries marked for
 * deletion are filtered here. «Belongs to the dossier» is answered only by the
 * view `literature_in_dossiers`.
 */
export class LiteratureLinkRepository {
  constructor(private db: Database.Database) {}

  /** Whether the dossier or entry exists and is not being deleted. */
  targetExists({ kind, id }: LiteratureLinkTarget): boolean {
    const sql =
      kind === 'dossier'
        ? 'SELECT 1 FROM dossiers WHERE id = ?'
        : 'SELECT 1 FROM sessions WHERE id = ? AND deleting_at IS NULL'
    return this.db.prepare(sql).get(id) !== undefined
  }

  /** true if the link is new. */
  link(workId: string, { kind, id }: LiteratureLinkTarget, now: Date = new Date()): boolean {
    const { links, column } = TABLES[kind]
    return (
      this.db
        .prepare(`INSERT OR IGNORE INTO ${links} (work_id, ${column}, linked_at) VALUES (?, ?, ?)`)
        .run(workId, id, now.toISOString()).changes > 0
    )
  }

  /** true if a link was removed. */
  unlink(workId: string, { kind, id }: LiteratureLinkTarget): boolean {
    const { links, column } = TABLES[kind]
    return (
      this.db.prepare(`DELETE FROM ${links} WHERE work_id = ? AND ${column} = ?`).run(workId, id)
        .changes > 0
    )
  }

  /** Works of several entries in ONE query, by title. Entries without any are missing. */
  refsForSessions(sessionIds: readonly string[]): Map<string, LiteratureRef[]> {
    const result = new Map<string, LiteratureRef[]>()
    if (sessionIds.length === 0) return result
    const rows = this.db
      .prepare(
        `SELECT l.session_id AS sessionId, w.id, w.title, w.author, w.year
         FROM literature_sessions l
         JOIN literature_works w ON w.id = l.work_id AND w.deleting_at IS NULL
         JOIN sessions s ON s.id = l.session_id AND s.deleting_at IS NULL
         WHERE l.session_id IN (SELECT value FROM json_each(?))
         ORDER BY w.title COLLATE NOCASE, w.id`
      )
      .all(JSON.stringify(sessionIds)) as RefRow[]
    for (const { sessionId, ...ref } of rows) group(result, sessionId, ref)
    return result
  }

  /** Dossiers each work is linked to directly, alphabetically. */
  dossiersForWorks(workIds: readonly string[]): Map<string, DossierRef[]> {
    const result = new Map<string, DossierRef[]>()
    if (workIds.length === 0) return result
    const rows = this.db
      .prepare(
        `SELECT l.work_id AS workId, d.id, d.first_name AS firstName, d.last_name AS lastName,
           d.public_id AS publicId, d.birth_date AS birthDate
         FROM literature_dossiers l
         JOIN dossiers d ON d.id = l.dossier_id
         WHERE l.work_id IN (SELECT value FROM json_each(?))
         ORDER BY d.last_name_norm, d.first_name_norm, d.id`
      )
      .all(JSON.stringify(workIds)) as DossierRow[]
    for (const { workId, ...ref } of rows) group(result, workId, ref)
    return result
  }

  /** Sitzungen and PDF-Dokumente each work is linked to, newest day first. */
  entriesForWorks(workIds: readonly string[]): Map<string, LiteratureLinkedEntry[]> {
    const result = new Map<string, LiteratureLinkedEntry[]>()
    if (workIds.length === 0) return result
    const rows = this.db
      .prepare(
        `SELECT l.work_id AS workId, s.id, s.type, s.status, s.title,
           s.title_plain AS titlePlain, ${SORT_DAY} AS sortDay
         FROM literature_sessions l
         JOIN sessions s ON s.id = l.session_id AND s.deleting_at IS NULL
         WHERE l.work_id IN (SELECT value FROM json_each(?))
         ORDER BY sortDay DESC, s.created_at DESC, s.id DESC`
      )
      .all(JSON.stringify(workIds)) as EntryRow[]
    for (const { workId, titlePlain, ...entry } of rows) {
      group(result, workId, { ...entry, titlePlain: titlePlain ?? entry.title })
    }
    return result
  }

  /**
   * Works that belong to a dossier: `sessionId` null for a direct link, else
   * the entry of the dossier the work is linked to. A work can appear several
   * times.
   */
  inDossier(dossierId: string): { workId: string; sessionId: string | null }[] {
    return this.db
      .prepare(
        `SELECT work_id AS workId, session_id AS sessionId
         FROM literature_in_dossiers WHERE dossier_id = ?`
      )
      .all(dossierId) as { workId: string; sessionId: string | null }[]
  }

  /**
   * All dossiers each work belongs to, directly or through an entry, each once,
   * in ONE query. Works without any are missing.
   */
  dossierIdsForWorks(workIds: readonly string[]): Map<string, string[]> {
    const result = new Map<string, string[]>()
    if (workIds.length === 0) return result
    const rows = this.db
      .prepare(
        `SELECT DISTINCT work_id AS workId, dossier_id AS dossierId
         FROM literature_in_dossiers
         WHERE work_id IN (SELECT value FROM json_each(?))
         ORDER BY dossier_id`
      )
      .all(JSON.stringify(workIds)) as { workId: string; dossierId: string }[]
    for (const { workId, dossierId } of rows) group(result, workId, dossierId)
    return result
  }

  /** Works that belong to a dossier, each once. */
  workIdsInDossier(dossierId: string): string[] {
    return this.db
      .prepare('SELECT DISTINCT work_id FROM literature_in_dossiers WHERE dossier_id = ?')
      .pluck()
      .all(dossierId) as string[]
  }

  countInDossier(dossierId: string): number {
    return this.db
      .prepare('SELECT COUNT(DISTINCT work_id) FROM literature_in_dossiers WHERE dossier_id = ?')
      .pluck()
      .get(dossierId) as number
  }

  /** Whether an entry is linked to the work. */
  hasEntries(workId: string): boolean {
    return (
      this.db.prepare('SELECT 1 FROM literature_sessions WHERE work_id = ? LIMIT 1').get(workId) !==
      undefined
    )
  }
}
