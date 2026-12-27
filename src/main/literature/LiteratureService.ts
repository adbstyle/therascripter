import type Database from 'better-sqlite3'
import { existsSync, rmSync } from 'fs'
import { dirname, join, resolve } from 'path'
import type {
  LiteratureListItem,
  LiteratureMetaPatch,
  LiteratureText
} from '../../shared/types/Literature'
import type {
  LiteratureActionResult,
  LiteratureOpenResult,
  LiteratureUpdateResult
} from '../../shared/types/ipc/LiteratureApi'
import { literatureReadability } from '../../shared/utils/literatureText'
import { checkpointAfterDelete } from '../db/maintenance'
import { LiteratureRepository, type LiteratureWork } from '../db/repositories/LiteratureRepository'
import {
  notifyLiteratureChanged,
  notifyLiteratureMetaChanged,
  notifyRecentChanged
} from '../services/ChangeEvents'
import { literatureFilePath } from './literatureFiles'
import type { LiteratureProcessor } from './LiteratureProcessor'
import { titleFromFileName } from './readers/metadataText'

export interface LiteratureServiceDeps {
  literatureDir: string
  processor: Pick<LiteratureProcessor, 'stateOf' | 'abortWork' | 'wake'>
  /** `shell.openPath`: '' on success, else an error text. */
  openPath(path: string): Promise<string>
  /** Tests: stands in for removing the directory of a work. */
  removeDir?(path: string): void
}

const NOT_FOUND = { ok: false, reason: 'not-found' } as const

/** Reading, editing, opening, retrying and removing works (Epic #193). */
export class LiteratureService {
  private repository: LiteratureRepository

  constructor(
    private db: Database.Database,
    private deps: LiteratureServiceDeps
  ) {
    this.repository = new LiteratureRepository(db)
  }

  list(): LiteratureListItem[] {
    return this.repository.list().map((work) => this.toItem(work))
  }

  get(id: string): LiteratureListItem | null {
    const work = this.repository.get(id)
    return work && this.toItem(work)
  }

  text(id: string): LiteratureText | null {
    const work = this.repository.get(id)
    if (!work) return null
    return {
      gen: work.textGen,
      parts: this.repository.partsOf(id, work.textGen).map(({ ord, text, state }) => ({
        ord,
        text,
        missing: state === 'empty' || state === 'failed'
      })),
      toc: this.repository.tocOf(id, work.textGen)
    }
  }

  /** An empty title falls back to the file name. */
  update(id: string, patch: LiteratureMetaPatch): LiteratureUpdateResult {
    const work = this.repository.get(id)
    if (!work) return NOT_FOUND
    this.repository.updateMeta(id, {
      title:
        patch.title === undefined
          ? undefined
          : patch.title.trim() || titleFromFileName(work.fileName),
      author: patch.author?.trim(),
      year: patch.year
    })
    notifyLiteratureChanged()
    notifyLiteratureMetaChanged(id)
    notifyRecentChanged()
    const item = this.get(id)
    return item ? { ok: true, item } : NOT_FOUND
  }

  async openOriginal(id: string): Promise<LiteratureOpenResult> {
    const work = this.repository.get(id)
    if (!work) return NOT_FOUND
    const path = literatureFilePath(work, this.deps.literatureDir)
    const inOwnDirectory = dirname(resolve(path)) === resolve(this.deps.literatureDir, work.id)
    if (!inOwnDirectory || !existsSync(path)) return { ok: false, reason: 'file-missing' }
    // The error text names the path, so it goes no further.
    return (await this.deps.openPath(path)) === '' ? { ok: true } : { ok: false, reason: 'no-app' }
  }

  /**
   * The work disappears at once; its files and rows follow. What cannot be
   * removed now is completed at the next start.
   */
  delete(id: string): LiteratureActionResult {
    if (!this.repository.markDeleting(id)) return NOT_FOUND
    this.deps.processor.abortWork(id)
    notifyLiteratureChanged([id])
    notifyRecentChanged()
    this.finishDeletion(id)
    this.deps.processor.wake()
    return { ok: true }
  }

  /** At startup: removals that were interrupted or failed. Returns how many are completed. */
  finishPendingDeletions(): number {
    return this.repository.markedIds().filter((id) => this.finishDeletion(id)).length
  }

  /** Does nothing for a work that is not failed or already being built. */
  retry(id: string): LiteratureActionResult {
    const work = this.repository.get(id)
    if (!work) return NOT_FOUND
    const failed = work.buildError !== null || work.failedCount > 0
    if (failed && work.buildGen === null) {
      this.deps.processor.abortWork(id)
      this.repository.queueRetry(id)
      notifyLiteratureChanged()
      this.deps.processor.wake()
    }
    return { ok: true }
  }

  private finishDeletion(id: string): boolean {
    let done = false
    try {
      // By the id alone: the file name is already blanked.
      const directory = join(this.deps.literatureDir, id)
      if (this.deps.removeDir) this.deps.removeDir(directory)
      else rmSync(directory, { recursive: true, force: true })
      this.repository.finishDeletion(id)
      done = true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code ?? 'unknown'
      console.error(`[Literature] Removal not completed (${id}, ${code})`)
    }
    checkpointAfterDelete(this.db, 'Literature')
    return done
  }

  private toItem(work: LiteratureWork): LiteratureListItem {
    const { id, title, author, year, format, createdAt } = work
    const { textGen, partCount, textlessCount, failedCount, wordCount } = work
    return {
      id,
      title,
      author,
      year,
      format,
      createdAt,
      processing: this.deps.processor.stateOf(work),
      readability: literatureReadability({ ...work, buildPending: work.buildGen !== null }),
      textGen,
      partCount,
      textlessCount,
      failedCount,
      wordCount,
      dossiers: [],
      entries: []
    }
  }
}
