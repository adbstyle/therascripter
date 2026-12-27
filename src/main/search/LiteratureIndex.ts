import type Database from 'better-sqlite3'
import { checkpointAfterDelete } from '../db/maintenance'
import type {
  LiteratureIndexRepository,
  LiteratureVectorWork
} from '../db/repositories/LiteratureIndexRepository'
import {
  LITERATURE_SEARCH_HOLD_MS,
  LITERATURE_VECTOR_MAX_FAILURES,
  SEARCH_VECTOR_BACKOFF_MS
} from '../../shared/search-config'
import {
  assembleLiteratureIndex,
  literatureChunks,
  literatureEmbeddingText,
  literatureUnitSlices,
  normalizeSection,
  type LiteratureChunk,
  type LiteratureSection
} from './literatureSections'
import type { SearchUnit } from './chunker'
import type { SearchModelInfo } from './searchModel'
import { SearchWorkerUnavailableError } from './SearchWorker'
import { quantizeVector, vectorToBlob } from './VectorStore'

/**
 * Text and vector phase of the Fachliteratur (#282), driven by the loop of
 * SearchIndexService: after sessions and notes, one section at a time. Removing
 * a work needs no step here, its index leaves by cascade. Logs name the work
 * id, the section and an error code only.
 */

export interface LiteratureIndexDeps {
  db: Database.Database
  repo: LiteratureIndexRepository
  now?: () => number
  resolveModel: () => SearchModelInfo | null
  embedDocuments: (texts: string[]) => Promise<Float32Array[]>
  /** Time of the last user query (ms); the vector phase holds back after it. */
  lastUserSearchAt: () => number
  /** The vectors of a work changed: update the vector store. */
  onVectorsChanged(workId: string): void
  /** The search state of a work changed. */
  onChanged(): void
}

/** `idle`: nothing to do. `held`: there is work, but the user is searching. */
export type LiteratureVectorOutcome = 'done' | 'idle' | 'held' | 'aborted'

/** The work whose index is being computed, across time slices. */
interface TextJob {
  workId: string
  gen: number
  parts: number[]
  read: number
  /** Slices of the part being read. */
  slices: Iterator<SearchUnit[]> | null
  units: SearchUnit[]
  chunks: LiteratureChunk[] | null
  normalized: Buffer[]
}

function errorCode(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: string; name?: string }
  return code ?? name ?? 'unknown'
}

export class LiteratureIndex {
  private now: () => number
  private job: TextJob | null = null
  /** Works whose text phase failed; tried again at the next start. */
  private skipped = new Set<string>()
  private deleted = new Set<string>()
  /**
   * The index being vectorised: its sections and the last part read. Parsing
   * them again for every section would grow with the square of the work. Index
   * ids are never reused.
   */
  private vectorising: {
    indexId: number
    sections: LiteratureSection[]
    part: { ord: number; text: string } | null
  } | null = null

  constructor(private deps: LiteratureIndexDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Removed works: no further text of them goes to the search process. */
  noteWorksDeleted(ids: readonly string[]): void {
    for (const id of ids) {
      this.deleted.add(id)
      if (this.job?.workId === id) this.job = null
    }
    this.vectorising = null
  }

  hasPendingText(): boolean {
    return this.job !== null || this.deps.repo.nextTextWork([...this.skipped]) !== null
  }

  /** At least one step, then as long as `left()`. true: more to do. */
  textSlice(left: () => boolean): boolean {
    try {
      this.advanceText(left)
    } catch (error) {
      const workId = this.job?.workId
      console.error(`[Search] Literature not indexed (${workId}, ${errorCode(error)})`)
      if (workId) this.skipped.add(workId)
      this.job = null
    }
    return this.hasPendingText()
  }

  private advanceText(left: () => boolean): void {
    const { repo, db } = this.deps
    if (this.job && !repo.isCurrentText(this.job.workId, this.job.gen)) this.job = null
    if (!this.job) {
      const next = repo.nextTextWork([...this.skipped])
      if (!next) return
      this.job = {
        ...next,
        parts: [],
        read: 0,
        slices: null,
        units: [],
        chunks: null,
        normalized: []
      }
      this.job.parts = repo.textParts(next.workId, next.gen)
    }
    const job = this.job
    while (job.read < job.parts.length) {
      const ord = job.parts[job.read]
      job.slices ??= literatureUnitSlices({ ord, text: repo.partText(job.workId, job.gen, ord) })
      const slice = job.slices.next()
      if (slice.done) {
        job.slices = null
        job.read++
        continue
      }
      for (const unit of slice.value) job.units.push(unit)
      if (!left()) return
    }
    job.chunks ??= literatureChunks(job.units)
    while (job.normalized.length < job.chunks.length) {
      job.normalized.push(normalizeSection(job.chunks[job.normalized.length].texts))
      if (!left()) return
    }
    const built = assembleLiteratureIndex(
      job.chunks.map((c) => c.section),
      job.normalized
    )
    const written = repo.writeIndex(job.workId, job.gen, built)
    this.job = null
    if (!written) return
    // The replaced generation must not stay in the WAL
    if (written.replaced) checkpointAfterDelete(db, 'Search')
    this.deps.onVectorsChanged(job.workId)
    this.deps.onChanged()
  }

  /**
   * One section. `onStart` is called before the model is used, so that the
   * caller can keep the search process alive.
   */
  async vectorStep(
    cancelled: () => boolean,
    onStart?: () => void
  ): Promise<LiteratureVectorOutcome> {
    if (cancelled()) return 'aborted'
    const { repo } = this.deps
    const model = this.deps.resolveModel()
    if (!model) return 'idle'
    const work = repo.nextVectorWork(model.modelId, new Date(this.now()).toISOString())
    if (!work) {
      this.vectorising = null
      return 'idle'
    }
    if (this.now() - this.deps.lastUserSearchAt() < LITERATURE_SEARCH_HOLD_MS) return 'held'
    if (work.vecModel !== model.modelId) {
      repo.startVectors(work, model.modelId)
      this.deps.onVectorsChanged(work.workId)
    }
    const ord = repo.vectorCount(work.id)
    if (this.vectorising?.indexId !== work.id) {
      this.vectorising = { indexId: work.id, sections: repo.sections(work.id), part: null }
    }
    const cache = this.vectorising
    const section = cache.sections[ord]
    if (!section) {
      this.fail(work, ord, 'no-section')
      return 'done'
    }
    const text = literatureEmbeddingText(section, (part) => {
      if (cache.part?.ord !== part) {
        cache.part = { ord: part, text: repo.partText(work.workId, work.gen, part) }
      }
      return cache.part.text
    })
    onStart?.()
    let vector: Float32Array
    try {
      ;[vector] = await this.deps.embedDocuments([text])
    } catch (error) {
      if (cancelled()) return 'aborted'
      const unavailable = error instanceof SearchWorkerUnavailableError
      // No process, a pause or a new task: not the fault of this section
      if (unavailable && error.kind !== 'request') return 'aborted'
      if (!this.deleted.has(work.workId)) this.fail(work, ord, errorCode(error))
      return unavailable ? 'aborted' : 'done'
    }
    if (cancelled()) return 'aborted'
    if (!this.deleted.has(work.workId)) {
      this.store(work, ord, vectorToBlob(quantizeVector(vector).q))
    }
    return 'done'
  }

  private store(work: LiteratureVectorWork, ord: number, vec: Buffer | null): void {
    if (this.deps.repo.writeVector(work, ord, vec) !== 'complete') return
    this.deps.onVectorsChanged(work.workId)
    this.deps.onChanged()
  }

  /** After repeated failures the section stays without a vector. */
  private fail(work: LiteratureVectorWork, ord: number, code: string): void {
    console.error(`[Search] Literature vector failed (${work.workId}, ${ord}, ${code})`)
    if (work.attempts + 1 >= LITERATURE_VECTOR_MAX_FAILURES) {
      this.store(work, ord, null)
      return
    }
    const delay =
      SEARCH_VECTOR_BACKOFF_MS[Math.min(work.attempts, SEARCH_VECTOR_BACKOFF_MS.length - 1)]
    this.deps.repo.recordVectorFailure(work, new Date(this.now() + delay).toISOString())
  }
}
