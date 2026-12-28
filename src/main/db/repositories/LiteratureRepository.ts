import type Database from 'better-sqlite3'
import { LITERATURE_MAX_ATTEMPTS } from '../../../shared/literature-config'
import type {
  LiteratureBuildError,
  LiteratureBuildMode,
  LiteratureFormat,
  LiteratureMetaPatch,
  LiteraturePartMethod,
  LiteraturePartState,
  LiteratureRef,
  LiteratureTocEntry
} from '../../../shared/types/Literature'
import { countWords } from '../../../shared/utils/literatureText'

export interface LiteratureWork extends LiteratureRef {
  format: LiteratureFormat
  fileName: string
  createdAt: string
  updatedAt: string
  textGen: number
  partCount: number
  textlessCount: number
  failedCount: number
  wordCount: number
  buildGen: number | null
  buildMode: LiteratureBuildMode
  buildError: LiteratureBuildError | null
  /** 1: the published text has a table of contents. */
  hasToc: number
}

export interface NewLiteratureWork {
  id: string
  format: LiteratureFormat
  fileName: string
  title: string
  author: string
  year: number | null
}

export interface LiteraturePart {
  id: number
  workId: string
  gen: number
  ord: number
  method: LiteraturePartMethod
  state: LiteraturePartState
  attempts: number
  text: string
}

/** Result of one step: finished, or handed over to text recognition. */
export type LiteraturePartResult =
  | { state: Exclude<LiteraturePartState, 'pending'>; text: string }
  | { state: 'pending'; method: 'ocr'; text: string }

export type LiteraturePublishResult = 'published' | 'no-text' | 'not-ready'

const COLUMNS = `w.id, w.format, w.file_name AS fileName, w.title, w.author, w.year,
  w.created_at AS createdAt, w.updated_at AS updatedAt, w.text_gen AS textGen,
  w.part_count AS partCount, w.textless_count AS textlessCount,
  w.failed_count AS failedCount, w.word_count AS wordCount, w.build_gen AS buildGen,
  w.build_mode AS buildMode, w.build_error AS buildError,
  EXISTS (SELECT 1 FROM literature_toc t WHERE t.work_id = w.id AND t.gen = w.text_gen) AS hasToc`

const PART_COLUMNS = `id, work_id AS workId, gen, ord, method, state, attempts, text`

/**
 * Works of the Fachliteratur, their text and table of contents (Epic #193,
 * Migration 031). A work marked for deletion (`deleting_at`) is invisible to
 * every method except `ids`, `markedIds` and `finishDeletion`.
 */
export class LiteratureRepository {
  constructor(private db: Database.Database) {}

  create(work: NewLiteratureWork, now: Date = new Date()): void {
    const at = now.toISOString()
    this.db
      .prepare(
        `INSERT INTO literature_works (id, format, file_name, title, author, year,
           created_at, updated_at, build_gen, build_queued_at)
         VALUES (@id, @format, @fileName, @title, @author, @year, @at, @at, 1, @at)`
      )
      .run({ ...work, at })
  }

  get(id: string): LiteratureWork | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM literature_works w WHERE w.id = ? AND w.deleting_at IS NULL`)
      .get(id) as LiteratureWork | undefined
    return row ?? null
  }

  findRef(id: string): LiteratureRef | null {
    const row = this.db
      .prepare(
        `SELECT id, title, author, year FROM literature_works
         WHERE id = ? AND deleting_at IS NULL`
      )
      .get(id) as LiteratureRef | undefined
    return row ?? null
  }

  /** Newest first. */
  list(): LiteratureWork[] {
    return this.db
      .prepare(
        `SELECT ${COLUMNS} FROM literature_works w WHERE w.deleting_at IS NULL
         ORDER BY w.created_at DESC, w.id DESC`
      )
      .all() as LiteratureWork[]
  }

  /** All ids including marked works, for the sweep of the directories. */
  ids(): string[] {
    return this.db.prepare('SELECT id FROM literature_works').pluck().all() as string[]
  }

  updateMeta(id: string, patch: LiteratureMetaPatch, now: Date = new Date()): boolean {
    const sets: string[] = []
    const values: (string | number | null)[] = []
    for (const column of ['title', 'author', 'year'] as const) {
      const value = patch[column]
      if (value === undefined) continue
      sets.push(`${column} = ?`)
      values.push(value)
    }
    sets.push('updated_at = ?')
    values.push(now.toISOString())
    return (
      this.db
        .prepare(
          `UPDATE literature_works SET ${sets.join(', ')} WHERE id = ? AND deleting_at IS NULL`
        )
        .run(...values, id).changes > 0
    )
  }

  /**
   * The work whose next step is due: works with a step that needs no text
   * recognition first (also a build that only waits to be published), then in
   * the order they were queued. Without a usable recogniser works that wait for
   * recognition are left out.
   */
  nextWork(recognizerUsable: boolean): LiteratureWork | null {
    const row = this.db
      .prepare(
        `SELECT * FROM (
           SELECT ${COLUMNS}, w.build_queued_at AS queuedAt,
             CASE
               WHEN EXISTS (SELECT 1 FROM literature_parts p WHERE p.work_id = w.id
                              AND p.gen = w.build_gen AND p.state = 'pending'
                              AND p.method = 'text') THEN 0
               WHEN EXISTS (SELECT 1 FROM literature_parts p WHERE p.work_id = w.id
                              AND p.gen = w.build_gen AND p.state = 'pending') THEN 1
               WHEN EXISTS (SELECT 1 FROM literature_parts p WHERE p.work_id = w.id
                              AND p.gen = w.build_gen) THEN 0
               WHEN w.build_mode = 'auto' THEN 0
               ELSE 1
             END AS needsRecognizer
           FROM literature_works w
           WHERE w.build_gen IS NOT NULL AND w.deleting_at IS NULL
         )
         WHERE needsRecognizer = 0 OR ?
         ORDER BY needsRecognizer, queuedAt, id
         LIMIT 1`
      )
      .get(recognizerUsable ? 1 : 0) as
      | (LiteratureWork & { queuedAt: string; needsRecognizer: number })
      | undefined
    if (!row) return null
    const { queuedAt: _queuedAt, needsRecognizer: _needsRecognizer, ...work } = row
    return work
  }

  /** Whether the parts of this build exist already. */
  hasParts(id: string, gen: number): boolean {
    return (
      this.db
        .prepare('SELECT 1 FROM literature_parts WHERE work_id = ? AND gen = ? LIMIT 1')
        .get(id, gen) !== undefined
    )
  }

  /**
   * Counts an attempt to open the file, before it happens: a file that takes
   * the app down is given up. Returns the number of this attempt, above 1 when
   * an earlier one was never released; 0: given up now (or the build is gone).
   */
  claimOpen(id: string, gen: number): number {
    return this.db.transaction(() => {
      const claimed = this.db
        .prepare(
          `UPDATE literature_works SET build_attempts = build_attempts + 1
           WHERE id = ? AND build_gen = ? AND deleting_at IS NULL AND build_attempts < ?`
        )
        .run(id, gen, LITERATURE_MAX_ATTEMPTS).changes
      if (claimed > 0) {
        return this.db
          .prepare('SELECT build_attempts FROM literature_works WHERE id = ?')
          .pluck()
          .get(id) as number
      }
      this.failBuild(id, gen, 'crashed')
      return 0
    })()
  }

  /** Takes an attempt to open back after an intended abort. */
  releaseOpen(id: string, gen: number): void {
    this.db
      .prepare(
        `UPDATE literature_works SET build_attempts = build_attempts - 1
         WHERE id = ? AND build_gen = ? AND build_attempts > 0`
      )
      .run(id, gen)
  }

  /**
   * Creates the pending parts of a build in one transaction. `tocFrom` keeps
   * the table of contents of that generation, for a build that never opens the
   * file.
   */
  startBuild(
    id: string,
    gen: number,
    partCount: number,
    method: LiteraturePartMethod,
    tocFrom?: number
  ): boolean {
    return this.db.transaction(() => {
      if (!this.isBuilding(id, gen)) return false
      const insert = this.db.prepare(
        `INSERT INTO literature_parts (work_id, gen, ord, method, state)
         VALUES (?, ?, ?, ?, 'pending')`
      )
      for (let ord = 0; ord < partCount; ord++) insert.run(id, gen, ord, method)
      this.db.prepare('UPDATE literature_works SET build_attempts = 0 WHERE id = ?').run(id)
      if (tocFrom !== undefined) this.copyToc(id, tocFrom, gen)
      return true
    })()
  }

  setToc(id: string, gen: number, entries: LiteratureTocEntry[]): void {
    this.db.transaction(() => {
      if (this.isBuilding(id, gen)) this.writeToc(id, gen, entries)
    })()
  }

  /** Leaves the bookmarks to one later attempt, after the text is published. */
  deferToc(id: string): void {
    this.db
      .prepare(
        `UPDATE literature_works SET toc_attempts_left = 1 WHERE id = ? AND deleting_at IS NULL`
      )
      .run(id)
  }

  /** The oldest published PDF whose bookmarks are still to be read (#303). */
  nextWithoutToc(): LiteratureWork | null {
    const row = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM literature_works w
         WHERE w.toc_attempts_left > 0 AND w.format = 'pdf' AND w.text_gen > 0
           AND w.build_gen IS NULL AND w.deleting_at IS NULL
         ORDER BY w.created_at, w.id LIMIT 1`
      )
      .get() as LiteratureWork | undefined
    return row ?? null
  }

  /** Counts an attempt to read the bookmarks, before the file is opened. */
  claimToc(id: string): boolean {
    return (
      this.db
        .prepare(
          `UPDATE literature_works SET toc_attempts_left = toc_attempts_left - 1
           WHERE id = ? AND toc_attempts_left > 0 AND deleting_at IS NULL`
        )
        .run(id).changes > 0
    )
  }

  /** Takes that attempt back after an intended abort. */
  releaseToc(id: string): void {
    this.db
      .prepare(
        `UPDATE literature_works SET toc_attempts_left = toc_attempts_left + 1
         WHERE id = ? AND deleting_at IS NULL`
      )
      .run(id)
  }

  /**
   * Adds the table of contents to the published text, unless that was replaced
   * meanwhile or is being replaced. No further attempt follows.
   */
  fillToc(id: string, gen: number, entries: LiteratureTocEntry[]): boolean {
    return this.db.transaction(() => {
      const current = this.db
        .prepare(
          `SELECT 1 FROM literature_works
           WHERE id = ? AND text_gen = ? AND build_gen IS NULL AND deleting_at IS NULL`
        )
        .get(id, gen)
      if (!current) return false
      this.writeToc(id, gen, entries)
      return true
    })()
  }

  /**
   * The next pending part (text steps before recognition), with the attempt
   * already counted and committed. A part that used up its attempts becomes
   * `failed` and the next one is taken.
   */
  claimNextPart(
    id: string,
    gen: number,
    methods: readonly LiteraturePartMethod[]
  ): LiteraturePart | null {
    if (methods.length === 0) return null
    return this.db.transaction(() => {
      if (!this.isBuilding(id, gen)) return null
      const marks = methods.map(() => '?').join(', ')
      const next = this.db.prepare(
        `SELECT ${PART_COLUMNS} FROM literature_parts
         WHERE work_id = ? AND gen = ? AND state = 'pending' AND method IN (${marks})
         ORDER BY method DESC, ord LIMIT 1`
      )
      for (;;) {
        const part = next.get(id, gen, ...methods) as LiteraturePart | undefined
        if (!part) return null
        if (part.attempts >= LITERATURE_MAX_ATTEMPTS) {
          this.db.prepare("UPDATE literature_parts SET state = 'failed' WHERE id = ?").run(part.id)
          continue
        }
        this.db
          .prepare('UPDATE literature_parts SET attempts = attempts + 1 WHERE id = ?')
          .run(part.id)
        return { ...part, attempts: part.attempts + 1 }
      }
    })()
  }

  /** Takes the attempt of a claimed part back after an intended abort. */
  releasePart(part: LiteraturePart): void {
    this.db
      .prepare(
        `UPDATE literature_parts SET attempts = attempts - 1
         WHERE id = ? AND work_id = ? AND gen = ? AND state = 'pending' AND attempts > 0`
      )
      .run(part.id, part.workId, part.gen)
  }

  /**
   * Stores the result of a step. Row ids are reused, so a late result only
   * lands on the same pending part of a build that still runs.
   */
  finishPart(part: LiteraturePart, result: LiteraturePartResult): boolean {
    const toRecognition = result.state === 'pending'
    return (
      this.db
        .prepare(
          `UPDATE literature_parts SET state = @state, text = @text,
             method = CASE WHEN @toRecognition THEN 'ocr' ELSE method END,
             attempts = CASE WHEN @toRecognition THEN 0 ELSE attempts END
           WHERE id = @id AND work_id = @workId AND gen = @gen AND state = 'pending'
             AND EXISTS (SELECT 1 FROM literature_works w WHERE w.id = @workId
                           AND w.build_gen = @gen AND w.deleting_at IS NULL)`
        )
        .run({
          state: result.state,
          text: result.text,
          toRecognition: toRecognition ? 1 : 0,
          id: part.id,
          workId: part.workId,
          gen: part.gen
        }).changes > 0
    )
  }

  /** Parts of a build: `done` are those that are not pending. */
  progress(id: string, gen: number): { done: number; total: number } {
    return this.db
      .prepare(
        `SELECT COUNT(*) FILTER (WHERE state <> 'pending') AS done, COUNT(*) AS total
         FROM literature_parts WHERE work_id = ? AND gen = ?`
      )
      .get(id, gen) as { done: number; total: number }
  }

  /** Whether all that is left of this build needs text recognition. */
  waitsForRecognition(id: string, gen: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT COUNT(*) > 0 AND COUNT(*) FILTER (WHERE method = 'text') = 0
           FROM literature_parts WHERE work_id = ? AND gen = ? AND state = 'pending'`
        )
        .pluck()
        .get(id, gen) === 1
    )
  }

  /**
   * Makes a finished build the text of the work, in one transaction. A build
   * without any text never replaces a text that has some: it is dropped with
   * `no-text`. `build_mode` stays.
   */
  publish(id: string, now: Date = new Date()): LiteraturePublishResult {
    return this.db.transaction((): LiteraturePublishResult => {
      const work = this.get(id)
      if (!work || work.buildGen === null) return 'not-ready'
      const gen = work.buildGen
      const parts = this.partsOf(id, gen)
      if (parts.length === 0 || parts.some((part) => part.state === 'pending')) return 'not-ready'

      const hasDone = parts.some((part) => part.state === 'done')
      if (!hasDone && this.hasDonePart(id, work.textGen)) {
        this.failBuild(id, gen, 'no-text')
        return 'no-text'
      }

      let words = 0
      for (const part of parts) if (part.state === 'done') words += countWords(part.text)
      this.db.prepare('DELETE FROM literature_parts WHERE work_id = ? AND gen < ?').run(id, gen)
      this.db.prepare('DELETE FROM literature_toc WHERE work_id = ? AND gen < ?').run(id, gen)
      this.db
        .prepare(
          `UPDATE literature_works SET text_gen = ?, part_count = ?, textless_count = ?,
             failed_count = ?, word_count = ?, build_gen = NULL, build_queued_at = NULL,
             build_attempts = 0, build_error = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(
          gen,
          parts.length,
          parts.filter((part) => part.state === 'empty').length,
          parts.filter((part) => part.state === 'failed').length,
          words,
          now.toISOString(),
          id
        )
      return 'published'
    })()
  }

  /** Ends a build with a work-level error; the published text stays. */
  failBuild(id: string, gen: number, error: LiteratureBuildError): void {
    this.db.transaction(() => {
      if (!this.isBuilding(id, gen)) return
      this.db.prepare('DELETE FROM literature_parts WHERE work_id = ? AND gen = ?').run(id, gen)
      this.db.prepare('DELETE FROM literature_toc WHERE work_id = ? AND gen = ?').run(id, gen)
      this.db
        .prepare(
          `UPDATE literature_works SET build_gen = NULL, build_queued_at = NULL,
             build_attempts = 0, build_error = ? WHERE id = ?`
        )
        .run(error, id)
    })()
  }

  /**
   * Queues a new build, replacing a running one. Returns its generation, null
   * if the work does not exist.
   */
  queueBuild(id: string, mode: LiteratureBuildMode, now: Date = new Date()): number | null {
    return this.db.transaction(() => {
      const work = this.get(id)
      if (!work) return null
      const gen = Math.max(work.textGen, work.buildGen ?? 0) + 1
      this.db
        .prepare('DELETE FROM literature_parts WHERE work_id = ? AND gen > ?')
        .run(id, work.textGen)
      this.db
        .prepare('DELETE FROM literature_toc WHERE work_id = ? AND gen > ?')
        .run(id, work.textGen)
      this.db
        .prepare(
          `UPDATE literature_works SET build_gen = ?, build_mode = ?, build_queued_at = ?,
             build_attempts = 0, build_error = NULL WHERE id = ?`
        )
        .run(gen, mode, now.toISOString(), id)
      return gen
    })()
  }

  /**
   * «Erneut versuchen». With failed parts in the published text only those are
   * done again, the others are copied; otherwise everything is built anew.
   * In mode `ocr` the parts to do again are recognised.
   */
  queueRetry(id: string, now: Date = new Date()): number | null {
    return this.db.transaction(() => {
      const work = this.get(id)
      if (!work) return null
      const gen = this.queueBuild(id, work.buildMode, now)
      if (gen === null || work.failedCount === 0) return gen
      this.db
        .prepare(
          `INSERT INTO literature_parts (work_id, gen, ord, method, state, attempts, text)
           SELECT work_id, ?, ord,
             CASE WHEN state = 'failed' AND ? = 'ocr' THEN 'ocr' ELSE method END,
             CASE WHEN state = 'failed' THEN 'pending' ELSE state END,
             CASE WHEN state = 'failed' THEN 0 ELSE attempts END, text
           FROM literature_parts WHERE work_id = ? AND gen = ?`
        )
        .run(gen, work.buildMode, id, work.textGen)
      this.copyToc(id, work.textGen, gen)
      return gen
    })()
  }

  /** Parts of one generation in reading order. Readers pass `textGen`. */
  partsOf(id: string, gen: number): LiteraturePart[] {
    return this.db
      .prepare(
        `SELECT ${PART_COLUMNS} FROM literature_parts
         WHERE work_id = ? AND gen = ?
           AND EXISTS (SELECT 1 FROM literature_works w
                       WHERE w.id = literature_parts.work_id AND w.deleting_at IS NULL)
         ORDER BY ord`
      )
      .all(id, gen) as LiteraturePart[]
  }

  tocOf(id: string, gen: number): LiteratureTocEntry[] {
    return this.db
      .prepare(
        `SELECT level, title, part, para FROM literature_toc
         WHERE work_id = ? AND gen = ?
           AND EXISTS (SELECT 1 FROM literature_works w
                       WHERE w.id = literature_toc.work_id AND w.deleting_at IS NULL)
         ORDER BY ord`
      )
      .all(id, gen) as LiteratureTocEntry[]
  }

  /**
   * First step of deleting, in one transaction: the work disappears from every
   * read, its title, author, year and file name are blanked, links and the
   * entry in «Zuletzt geöffnet» are removed. false: no such work.
   */
  markDeleting(id: string, now: Date = new Date()): boolean {
    return this.db.transaction(() => {
      const marked = this.db
        .prepare(
          `UPDATE literature_works SET deleting_at = ?, title = '', author = '', year = NULL,
             file_name = '', build_gen = NULL, build_queued_at = NULL
           WHERE id = ? AND deleting_at IS NULL`
        )
        .run(now.toISOString(), id).changes
      if (marked === 0) return false
      for (const table of ['literature_dossiers', 'literature_sessions', 'recent_items']) {
        this.db.prepare(`DELETE FROM ${table} WHERE work_id = ?`).run(id)
      }
      return true
    })()
  }

  /** Works whose deletion was started but not finished. */
  markedIds(): string[] {
    return this.db
      .prepare('SELECT id FROM literature_works WHERE deleting_at IS NOT NULL')
      .pluck()
      .all() as string[]
  }

  /** Last step of deleting; the cascade takes text and table of contents. */
  finishDeletion(id: string): void {
    this.db.prepare('DELETE FROM literature_works WHERE id = ? AND deleting_at IS NOT NULL').run(id)
  }

  /** Inside a transaction. */
  private writeToc(id: string, gen: number, entries: LiteratureTocEntry[]): void {
    this.db.prepare('DELETE FROM literature_toc WHERE work_id = ? AND gen = ?').run(id, gen)
    const insert = this.db.prepare(
      `INSERT INTO literature_toc (work_id, gen, ord, level, title, part, para)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    entries.forEach((entry, ord) =>
      insert.run(id, gen, ord, entry.level, entry.title, entry.part, entry.para)
    )
    this.db.prepare('UPDATE literature_works SET toc_attempts_left = 0 WHERE id = ?').run(id)
  }

  private copyToc(id: string, from: number, to: number): void {
    this.db
      .prepare(
        `INSERT INTO literature_toc (work_id, gen, ord, level, title, part, para)
         SELECT work_id, ?, ord, level, title, part, para
         FROM literature_toc WHERE work_id = ? AND gen = ?`
      )
      .run(to, id, from)
  }

  private isBuilding(id: string, gen: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM literature_works
           WHERE id = ? AND build_gen = ? AND deleting_at IS NULL`
        )
        .get(id, gen) !== undefined
    )
  }

  private hasDonePart(id: string, gen: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 FROM literature_parts WHERE work_id = ? AND gen = ? AND state = 'done' LIMIT 1`
        )
        .get(id, gen) !== undefined
    )
  }
}
