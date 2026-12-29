import type Database from 'better-sqlite3'
import { existsSync, rmSync } from 'fs'
import { dirname, join, resolve } from 'path'
import type { DossierRef } from '../../shared/types/Dossier'
import type {
  DossierLiteratureItem,
  LiteratureLinkedEntry,
  LiteratureListItem,
  LiteratureMetaPatch,
  LiteratureSearchState,
  LiteratureText
} from '../../shared/types/Literature'
import type {
  LiteratureActionResult,
  LiteratureOpenResult,
  LiteratureRestartResult,
  LiteratureUpdateResult
} from '../../shared/types/ipc/LiteratureApi'
import { literatureSearchState } from '../../shared/utils/literatureSearchState'
import { literatureReadability } from '../../shared/utils/literatureText'
import { checkpointAfterDelete } from '../db/maintenance'
import {
  LiteratureIndexRepository,
  type LiteratureIndexState
} from '../db/repositories/LiteratureIndexRepository'
import { LiteratureLinkRepository } from '../db/repositories/LiteratureLinkRepository'
import { LiteratureRepository, type LiteratureWork } from '../db/repositories/LiteratureRepository'
import {
  notifyLiteratureChanged,
  notifyLiteratureMetaChanged,
  notifyRecentChanged,
  notifySessionsChanged
} from '../services/ChangeEvents'
import { literatureFilePath } from './literatureFiles'
import type { LiteratureProcessor } from './LiteratureProcessor'
import { titleFromFileName } from './readers/metadataText'

export interface LiteratureServiceDeps {
  literatureDir: string
  processor: Pick<LiteratureProcessor, 'stateOf' | 'abortWork' | 'wake'>
  /** `shell.openPath`: '' on success, else an error text. */
  openPath(path: string): Promise<string>
  /** Installed search model; null or absent: vectors are not expected. */
  searchModelId?(): string | null
  /** Tests: stands in for removing the directory of a work. */
  removeDir?(path: string): void
}

const NOT_FOUND = { ok: false, reason: 'not-found' } as const

interface WorkLinks {
  dossiers: Map<string, DossierRef[]>
  entries: Map<string, LiteratureLinkedEntry[]>
  dossierIds: Map<string, string[]>
}

function searchRow(
  work: LiteratureWork,
  states: ReadonlyMap<string, LiteratureIndexState>
): Parameters<typeof literatureSearchState>[0] {
  const state = states.get(work.id)
  return {
    textGen: work.textGen,
    wordCount: work.wordCount,
    buildPending: work.buildGen !== null,
    indexed: state !== undefined,
    vecDone: state?.vecDone ?? false,
    vecModel: state?.vecModel ?? null
  }
}

/** Reading, editing, opening, retrying, recognising anew and removing works (Epic #193). */
export class LiteratureService {
  private repository: LiteratureRepository
  private links: LiteratureLinkRepository
  private index: LiteratureIndexRepository

  constructor(
    private db: Database.Database,
    private deps: LiteratureServiceDeps
  ) {
    this.repository = new LiteratureRepository(db)
    this.links = new LiteratureLinkRepository(db)
    this.index = new LiteratureIndexRepository(db)
  }

  list(): LiteratureListItem[] {
    return this.toItems(this.repository.list())
  }

  get(id: string): LiteratureListItem | null {
    const work = this.repository.get(id)
    return work && this.toItems([work])[0]
  }

  /** Works that belong to a dossier, each once with where it comes from. */
  listForDossier(dossierId: string): DossierLiteratureItem[] {
    const sources = new Map<string, Set<string | null>>()
    for (const { workId, sessionId } of this.links.inDossier(dossierId)) {
      sources.set(workId, (sources.get(workId) ?? new Set()).add(sessionId))
    }
    return this.toItems(this.repository.list().filter((work) => sources.has(work.id))).map(
      (item) => {
        const from = sources.get(item.id)!
        return {
          ...item,
          direct: from.has(null),
          via: item.entries.filter((entry) => from.has(entry.id))
        }
      }
    )
  }

  /** Works linked to a Sitzung or PDF-Dokument. */
  listForSession(sessionId: string): LiteratureListItem[] {
    const refs = this.links.refsForSessions([sessionId]).get(sessionId) ?? []
    const ids = new Set(refs.map((ref) => ref.id))
    return this.toItems(this.repository.list().filter((work) => ids.has(work.id)))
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
    // Cards of linked entries show the title
    if (this.links.hasEntries(id)) notifySessionsChanged()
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
    const onCards = this.links.hasEntries(id)
    if (!this.repository.markDeleting(id)) return NOT_FOUND
    this.deps.processor.abortWork(id)
    if (onCards) notifySessionsChanged()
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

  /**
   * Recognises all pages of a PDF again, replacing a running build. Title,
   * author, year and links stay, and the old text until the new one is complete.
   */
  restartOcr(id: string): LiteratureRestartResult {
    const work = this.repository.get(id)
    if (!work) return NOT_FOUND
    if (work.format !== 'pdf') return { ok: false, reason: 'not-pdf' }
    this.deps.processor.abortWork(id)
    this.repository.queueBuild(id, 'ocr')
    notifyLiteratureChanged()
    this.deps.processor.wake()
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

  /** The links of all works in three queries, however many works there are. */
  private toItems(works: LiteratureWork[]): LiteratureListItem[] {
    const ids = works.map((work) => work.id)
    const links: WorkLinks = {
      dossiers: this.links.dossiersForWorks(ids),
      entries: this.links.entriesForWorks(ids),
      dossierIds: this.links.dossierIdsForWorks(ids)
    }
    const states = new Map(this.index.states(ids).map((state) => [state.workId, state]))
    const modelId = this.deps.searchModelId?.() ?? null
    return works.map((work) =>
      this.toItem(work, links, literatureSearchState(searchRow(work, states), modelId))
    )
  }

  private toItem(
    work: LiteratureWork,
    links: WorkLinks,
    search: LiteratureSearchState
  ): LiteratureListItem {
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
      search,
      textGen,
      partCount,
      textlessCount,
      failedCount,
      wordCount,
      hasToc: work.hasToc === 1,
      dossiers: links.dossiers.get(id) ?? [],
      entries: links.entries.get(id) ?? [],
      dossierIds: links.dossierIds.get(id) ?? []
    }
  }
}
