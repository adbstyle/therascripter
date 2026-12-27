import type Database from 'better-sqlite3'
import type { LiteratureFormat } from '../../../shared/types/Literature'
import type { BuiltLiteratureIndex, LiteratureSection } from '../../search/literatureSections'

/**
 * Search index of the Fachliteratur (Migration 032). An index row is current
 * while its `gen` equals `text_gen` of a work that is not being deleted; every
 * read joins that condition. Writes after an await name the row by id, work and
 * generation.
 */

const CURRENT = `w.id = i.work_id AND w.text_gen = i.gen AND w.deleting_at IS NULL`

/** The row a late result belongs to. */
export interface LiteratureIndexKey {
  id: number
  workId: string
  gen: number
}

export interface LiteratureVectorWork extends LiteratureIndexKey {
  sectionCount: number
  vecModel: string | null
  attempts: number
}

export interface LiteratureIndexState {
  workId: string
  vecDone: boolean
  vecModel: string | null
}

/** A work as a search reads it: metadata and the state of its index. */
export interface LiteratureSearchWork {
  id: string
  title: string
  author: string
  year: number | null
  format: LiteratureFormat
  createdAt: string
  textGen: number
  buildPending: boolean
  wordCount: number
  textlessCount: number
  failedCount: number
  /** null: no index of the published text. */
  indexId: number | null
  vecDone: boolean
  vecModel: string | null
}

export interface LiteratureVectorRow {
  ord: number
  vec: Buffer
}

export class LiteratureIndexRepository {
  constructor(private db: Database.Database) {}

  // ── Text phase ──────────────────────────────────────────────────────────

  /** The smallest work whose published text is not indexed yet. */
  nextTextWork(skip: readonly string[] = []): { workId: string; gen: number } | null {
    const row = this.db
      .prepare(
        `SELECT w.id AS workId, w.text_gen AS gen FROM literature_works w
         LEFT JOIN literature_index i ON i.work_id = w.id AND i.gen = w.text_gen
         WHERE w.text_gen > 0 AND w.deleting_at IS NULL AND i.id IS NULL
           AND w.id NOT IN (SELECT value FROM json_each(?))
         ORDER BY w.part_count, w.id LIMIT 1`
      )
      .get(JSON.stringify(skip)) as { workId: string; gen: number } | undefined
    return row ?? null
  }

  isCurrentText(workId: string, gen: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM literature_works
           WHERE id = ? AND text_gen = ? AND deleting_at IS NULL`
        )
        .get(workId, gen) !== undefined
    )
  }

  /** `ord` of the parts with text. */
  textParts(workId: string, gen: number): number[] {
    return this.db
      .prepare(
        `SELECT ord FROM literature_parts
         WHERE work_id = ? AND gen = ? AND text <> '' ORDER BY ord`
      )
      .pluck()
      .all(workId, gen) as number[]
  }

  partText(workId: string, gen: number, ord: number): string {
    const text = this.db
      .prepare('SELECT text FROM literature_parts WHERE work_id = ? AND gen = ? AND ord = ?')
      .pluck()
      .get(workId, gen, ord) as string | undefined
    return text ?? ''
  }

  /**
   * Stores the index of a generation in one transaction, replacing an older
   * one. null: the text is no longer the published one.
   */
  writeIndex(
    workId: string,
    gen: number,
    built: BuiltLiteratureIndex
  ): { replaced: boolean } | null {
    return this.db.transaction(() => {
      if (!this.isCurrentText(workId, gen)) return null
      const replaced =
        this.db.prepare('DELETE FROM literature_index WHERE work_id = ?').run(workId).changes > 0
      const count = built.sections.length
      const indexId = this.db
        .prepare(
          `INSERT INTO literature_index (work_id, gen, section_count, vec_done)
           VALUES (?, ?, ?, ?)`
        )
        .run(workId, gen, count, count === 0 ? 1 : 0).lastInsertRowid
      const { offsets } = built
      this.db
        .prepare(
          `INSERT INTO literature_index_text (index_id, sections, offsets, norm)
           VALUES (?, ?, ?, ?)`
        )
        .run(
          indexId,
          JSON.stringify(built.sections.map((s) => s.units)),
          Buffer.from(offsets.buffer, offsets.byteOffset, offsets.byteLength),
          built.norm
        )
      return { replaced }
    })()
  }

  // ── Reading the index ───────────────────────────────────────────────────

  sections(indexId: number): LiteratureSection[] {
    const json = this.db
      .prepare('SELECT sections FROM literature_index_text WHERE index_id = ?')
      .pluck()
      .get(indexId) as string | undefined
    if (json === undefined) return []
    return (JSON.parse(json) as LiteratureSection['units'][]).map((units) => ({ units }))
  }

  /** Blob and offsets of the current index of a work, for the exact scan. */
  scanData(workId: string): { indexId: number; norm: Buffer; offsets: Uint32Array } | null {
    const row = this.db
      .prepare(
        `SELECT i.id AS indexId, t.norm, t.offsets FROM literature_index i
         JOIN literature_works w ON ${CURRENT}
         JOIN literature_index_text t ON t.index_id = i.id
         WHERE i.work_id = ?`
      )
      .get(workId) as { indexId: number; norm: Buffer; offsets: Buffer } | undefined
    if (!row) return null
    const { indexId, norm, offsets } = row
    // A Uint32Array needs a 4-byte aligned start
    const bytes = offsets.byteOffset % 4 === 0 ? offsets : new Uint8Array(offsets)
    return {
      indexId,
      norm,
      offsets: new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
    }
  }

  /** State of the works that have a current index. */
  states(workIds: readonly string[]): LiteratureIndexState[] {
    const rows = this.db
      .prepare(
        `SELECT i.work_id AS workId, i.vec_done AS vecDone, i.vec_model AS vecModel
         FROM literature_index i JOIN literature_works w ON ${CURRENT}
         WHERE i.work_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(workIds)) as Array<{
      workId: string
      vecDone: number
      vecModel: string | null
    }>
    return rows.map((row) => ({ ...row, vecDone: row.vecDone === 1 }))
  }

  /** Works not being deleted, newest first; `workIds` null: all of them. */
  searchWorks(workIds: readonly string[] | null): LiteratureSearchWork[] {
    const filter = workIds === null ? '' : 'AND w.id IN (SELECT value FROM json_each(?))'
    const rows = this.db
      .prepare(
        `SELECT w.id, w.title, w.author, w.year, w.format, w.created_at AS createdAt,
           w.text_gen AS textGen, w.build_gen IS NOT NULL AS buildPending,
           w.word_count AS wordCount, w.textless_count AS textlessCount,
           w.failed_count AS failedCount, i.id AS indexId, i.vec_done AS vecDone,
           i.vec_model AS vecModel
         FROM literature_works w
         LEFT JOIN literature_index i ON i.work_id = w.id AND i.gen = w.text_gen
         WHERE w.deleting_at IS NULL ${filter}
         ORDER BY w.created_at DESC, w.id DESC`
      )
      .all(...(workIds === null ? [] : [JSON.stringify(workIds)])) as Array<
      Omit<LiteratureSearchWork, 'buildPending' | 'vecDone'> & {
        buildPending: number
        vecDone: number | null
      }
    >
    return rows.map((row) => ({
      ...row,
      buildPending: row.buildPending === 1,
      vecDone: row.vecDone === 1
    }))
  }

  // ── Vector phase ────────────────────────────────────────────────────────

  /** The smallest current work that lacks vectors of this model and is due. */
  nextVectorWork(modelId: string, nowIso: string): LiteratureVectorWork | null {
    const row = this.db
      .prepare(
        `SELECT i.id, i.work_id AS workId, i.gen, i.section_count AS sectionCount,
           i.vec_model AS vecModel, i.vec_attempts AS attempts
         FROM literature_index i JOIN literature_works w ON ${CURRENT}
         WHERE i.section_count > 0 AND (i.vec_done = 0 OR i.vec_model <> ?)
           AND (i.vec_next_attempt_at IS NULL OR i.vec_next_attempt_at <= ?)
         ORDER BY i.section_count, i.work_id LIMIT 1`
      )
      .get(modelId, nowIso) as LiteratureVectorWork | undefined
    return row ?? null
  }

  /** Drops vectors of another model before the first section of this one. */
  startVectors(key: LiteratureIndexKey, modelId: string): void {
    this.db.transaction(() => {
      if (!this.isCurrentIndex(key)) return
      this.db.prepare('DELETE FROM literature_vectors WHERE index_id = ?').run(key.id)
      this.db
        .prepare(
          `UPDATE literature_index SET vec_model = ?, vec_done = 0, vec_attempts = 0,
             vec_next_attempt_at = NULL WHERE id = ?`
        )
        .run(modelId, key.id)
    })()
  }

  /** Sections are vectorised in order, so this is the next missing `ord`. */
  vectorCount(indexId: number): number {
    return this.db
      .prepare('SELECT COUNT(*) FROM literature_vectors WHERE index_id = ?')
      .pluck()
      .get(indexId) as number
  }

  /**
   * One vector (null: given up). With the last section the work is done, in the
   * same transaction. `gone`: the row is no longer the current one.
   */
  writeVector(
    key: LiteratureIndexKey,
    ord: number,
    vec: Buffer | null
  ): 'stored' | 'complete' | 'gone' {
    return this.db.transaction(() => {
      if (!this.isCurrentIndex(key)) return 'gone'
      this.db
        .prepare('INSERT OR REPLACE INTO literature_vectors (index_id, ord, vec) VALUES (?, ?, ?)')
        .run(key.id, ord, vec)
      this.db
        .prepare(
          `UPDATE literature_index SET vec_attempts = 0, vec_next_attempt_at = NULL,
             vec_done = (section_count <= ?) WHERE id = ?`
        )
        .run(this.vectorCount(key.id), key.id)
      return this.isDone(key.id) ? 'complete' : 'stored'
    })()
  }

  recordVectorFailure(key: LiteratureIndexKey, nextAttemptAt: string): void {
    this.db
      .prepare(
        `UPDATE literature_index SET vec_attempts = vec_attempts + 1, vec_next_attempt_at = ?
         WHERE id = ? AND work_id = ? AND gen = ?`
      )
      .run(nextAttemptAt, key.id, key.workId, key.gen)
  }

  /** Works whose vectors of this model are complete. */
  vectorWorkIds(modelId: string): string[] {
    return this.db
      .prepare(
        `SELECT i.work_id FROM literature_index i JOIN literature_works w ON ${CURRENT}
         WHERE i.vec_done = 1 AND i.vec_model = ?`
      )
      .pluck()
      .all(modelId) as string[]
  }

  /** Vectors of a complete work with its sections; null: nothing to load. */
  vectorsOf(
    workId: string,
    modelId: string
  ): { sections: LiteratureSection[]; rows: LiteratureVectorRow[] } | null {
    const indexId = this.db
      .prepare(
        `SELECT i.id FROM literature_index i JOIN literature_works w ON ${CURRENT}
         WHERE i.work_id = ? AND i.vec_done = 1 AND i.vec_model = ?`
      )
      .pluck()
      .get(workId, modelId) as number | undefined
    if (indexId === undefined) return null
    const rows = this.db
      .prepare(
        `SELECT ord, vec FROM literature_vectors
         WHERE index_id = ? AND vec IS NOT NULL ORDER BY ord`
      )
      .all(indexId) as LiteratureVectorRow[]
    return { sections: this.sections(indexId), rows }
  }

  private isDone(indexId: number): boolean {
    return (
      this.db.prepare('SELECT vec_done FROM literature_index WHERE id = ?').pluck().get(indexId) ===
      1
    )
  }

  private isCurrentIndex({ id, workId, gen }: LiteratureIndexKey): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM literature_index i JOIN literature_works w ON ${CURRENT}
           WHERE i.id = ? AND i.work_id = ? AND i.gen = ?`
        )
        .get(id, workId, gen) !== undefined
    )
  }
}
