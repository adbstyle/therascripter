import type Database from 'better-sqlite3'
import {
  LiteratureIndexRepository,
  type LiteratureSearchWork
} from '../db/repositories/LiteratureIndexRepository'
import {
  SEARCH_LITERATURE_ANCHOR_CHARS,
  LITERATURE_SCAN_YIELD_MS
} from '../../shared/search-config'
import { isSearchPending } from '../../shared/utils/literatureSearchState'
import { literatureReadability } from '../../shared/utils/literatureText'
import { normalizeSearchText } from '../../shared/utils/search-normalize'
import type { LiteraturePassage } from '../../shared/types/Literature'
import type {
  LiteratureCoverage,
  LiteratureHit,
  LiteratureSearchResults,
  LiteratureWorkResult,
  SemanticSearchStatus
} from '../../shared/types/Search'
import { queryWords } from './exactSearch'
import { literatureBm25, scanLiterature, type LiteratureScanHit } from './literatureExact'
import type { LiteratureSection, LiteratureUnitRef } from './literatureSections'
import { compareChunks, compareDocuments, pickHits, type ChunkCandidate } from './ranking'
import { semanticFailureStatus, semanticStatusOf, type SemanticSearchDeps } from './SearchService'
import { buildSnippet, findMatches, type UnitMatch } from './snippet'
import type { ScoredChunk, VectorStore } from './VectorStore'

/**
 * Search in the Fachliteratur (#282, #283): exact scan over the blob of each
 * work, cosine over the vectors of the finished works, one ranking. Hits are
 * built with yields in between; the works are then read once more,
 * synchronously, so that nothing removed, unlinked or rebuilt meanwhile is in
 * the answer. Queries are never logged.
 */

export type LiteratureSemanticDeps = Pick<
  SemanticSearchDeps,
  'embedQuery' | 'getState' | 'getUserReason' | 'resolveModel'
> & { store: VectorStore }

export interface LiteratureSearchDeps {
  db: Database.Database
  /** Absent: exact search only. */
  semantic?: LiteratureSemanticDeps | null
}

export interface LiteratureSearchOptions {
  /**
   * The works in scope, null = the whole library. Called again before the
   * answer is built, so that an unlinked work drops out.
   */
  workIds: (() => readonly string[]) | null
  /** Match title, author and year (library only). */
  titles: boolean
  perWork: number
  maxWorks: number
  /** Of these, works without an exact or title match. */
  maxSemanticWorks: number
  /** null: every section counts. */
  threshold: number | null
  isCancelled?: () => boolean
}

export interface LiteratureSearchAnswer {
  literature: LiteratureSearchResults
  semantic: SemanticSearchStatus
}

/** What an AI application may search (#284); filtered before every limit. */
export interface LiteratureSearchScope {
  workIds: string[]
  perWork: number
  limit: number
  threshold: number | null
}

export interface LiteratureHitRef {
  workId: string
  /** The section, one passage per page or EPUB section it covers. */
  passages: LiteraturePassage[]
  kind: 'exact' | 'semantic'
}

export interface AiLiteratureSearcher {
  exact(query: string, scope: LiteratureSearchScope): Promise<LiteratureHitRef[]>
  /** Exact hits first, then by meaning. Never throws for an unavailable model. */
  complete(
    query: string,
    scope: LiteratureSearchScope
  ): Promise<{ hits: LiteratureHitRef[]; semantic: SemanticSearchStatus }>
  /** Those whose text is not fully indexed (words or vectors). */
  incomplete(workIds: string[]): Set<string>
}

interface ExactScan {
  indexId: number
  offsets: Uint32Array
  hits: LiteratureScanHit[]
}

interface Scans {
  works: Map<string, ExactScan>
  /** Statistics over all works searched, for BM25. */
  df: number[]
  count: number
  length: number
}

/** A work with its candidates, after the last check. */
interface Match {
  work: LiteratureSearchWork
  titleHits: LiteratureHit[]
  candidates: ChunkCandidate[]
  hasExact: boolean
  maxCosine: number | null
  bestBm25: number | null
}

interface Collected {
  matches: Match[]
  terms: string[]
}

/** Chunk ids unique within one answer (`ord` alone repeats between works). */
const SLOT = 1_000_000
/** Sections by meaning kept per work, times the hits shown: overlaps merge some. */
const CANDIDATES_PER_HIT = 10

const yieldToLoop = (): Promise<void> => new Promise((r) => setImmediate(r))

/** Yields once enough time has passed since the last yield. */
function pauser(): () => Promise<void> {
  let sliceStart = performance.now()
  return async () => {
    if (performance.now() - sliceStart < LITERATURE_SCAN_YIELD_MS) return
    await yieldToLoop()
    sliceStart = performance.now()
  }
}

/** Same length as the part text, so offsets stay valid. */
const flatten = (text: string): string => text.replace(/\n/g, ' ')

function compareMatches(a: Match, b: Match): number {
  const title = Number(b.titleHits.length > 0) - Number(a.titleHits.length > 0)
  if (title !== 0) return title
  const document = (m: Match): Parameters<typeof compareDocuments>[0] => ({
    sessionId: m.work.id,
    sortDay: m.work.createdAt,
    hasExact: m.hasExact,
    maxCosine: m.maxCosine,
    bestBm25: m.bestBm25,
    hits: []
  })
  return compareDocuments(document(a), document(b))
}

/** Every word in title, author or year, at least one of them in title or author. */
function titleHits(work: LiteratureSearchWork, words: string[]): LiteratureHit[] {
  if (words.length === 0) return []
  const title = normalizeSearchText(work.title)
  const author = normalizeSearchText(work.author)
  const year = work.year === null ? '' : String(work.year)
  const inName = (w: string): boolean => title.includes(w) || author.includes(w)
  if (!words.every((w) => inName(w) || year.includes(w)) || !words.some(inName)) return []
  const hits: LiteratureHit[] = []
  for (const field of ['title', 'author'] as const) {
    const matches = findMatches(work[field], words)
    if (matches.length === 0) continue
    hits.push({ field, kind: 'exact', snippet: buildSnippet(work[field], matches) })
  }
  return hits
}

function sectionsShare(
  a: LiteratureSection | undefined,
  b: LiteratureSection | undefined
): boolean {
  if (!a || !b) return false
  return a.units.some(([p, s, e]) => b.units.some(([q, t, f]) => p === q && s === t && e === f))
}

/** The passages of a section: per part from its first to its last unit. */
function passagesOf(section: LiteratureSection, gen: number): LiteraturePassage[] {
  const passages: LiteraturePassage[] = []
  for (const [part, start, end] of section.units) {
    const last = passages[passages.length - 1]
    if (last?.part === part) {
      last.start = Math.min(last.start, start)
      last.end = Math.max(last.end, end)
    } else passages.push({ gen, part, start, end })
  }
  return passages
}

export class LiteratureSearch implements AiLiteratureSearcher {
  private repo: LiteratureIndexRepository

  constructor(private deps: LiteratureSearchDeps) {
    this.repo = new LiteratureIndexRepository(deps.db)
  }

  /** Stand der Suche nach Bedeutung, bevor sie versucht wird. */
  semanticStatus(): SemanticSearchStatus {
    const semantic = this.deps.semantic
    if (!semantic) return 'model-missing'
    return semanticStatusOf(this.userReason())
  }

  private userReason(): ReturnType<SemanticSearchDeps['getState']>['reason'] {
    const semantic = this.deps.semantic!
    return semantic.getUserReason ? semantic.getUserReason() : semantic.getState().reason
  }

  private modelId(): string | null {
    return this.deps.semantic?.resolveModel()?.modelId ?? null
  }

  /** Exact and title hits only, without waiting for the model. */
  async find(query: string, options: LiteratureSearchOptions): Promise<LiteratureSearchResults> {
    const sections = new Map<number, LiteratureSection[]>()
    const terms = queryWords(query)
    const scans = await this.scan(terms, options, sections)
    return this.results(this.collect(terms, scans, [], options), options, sections)
  }

  /** Exact hits and hits by meaning. */
  async findAll(query: string, options: LiteratureSearchOptions): Promise<LiteratureSearchAnswer> {
    const sections = new Map<number, LiteratureSection[]>()
    const { terms, scans, scored, semantic } = await this.gather(query, options, sections)
    const collected = this.collect(terms, scans, scored, options)
    return { literature: await this.results(collected, options, sections), semantic }
  }

  coverage(workIds: readonly string[] | null): LiteratureCoverage {
    return this.coverageOf(this.repo.searchWorks(workIds))
  }

  async exact(query: string, scope: LiteratureSearchScope): Promise<LiteratureHitRef[]> {
    const options = this.aiOptions(scope)
    const sections = new Map<number, LiteratureSection[]>()
    const terms = queryWords(query)
    const scans = await this.scan(terms, options, sections)
    return this.hitRefs(this.collect(terms, scans, [], options), options, scope, sections)
  }

  async complete(
    query: string,
    scope: LiteratureSearchScope
  ): Promise<{ hits: LiteratureHitRef[]; semantic: SemanticSearchStatus }> {
    const options = this.aiOptions(scope)
    const sections = new Map<number, LiteratureSection[]>()
    const { terms, scans, scored, semantic } = await this.gather(query, options, sections)
    const collected = this.collect(terms, scans, scored, options)
    return { hits: await this.hitRefs(collected, options, scope, sections), semantic }
  }

  incomplete(workIds: string[]): Set<string> {
    const modelId = this.modelId()
    return new Set(
      this.repo
        .searchWorks(workIds)
        .filter((work) => this.isPending(work, modelId))
        .map((work) => work.id)
    )
  }

  private aiOptions(scope: LiteratureSearchScope): LiteratureSearchOptions {
    return {
      workIds: () => scope.workIds,
      titles: false,
      perWork: scope.perWork,
      maxWorks: scope.workIds.length,
      maxSemanticWorks: scope.workIds.length,
      threshold: scope.threshold
    }
  }

  private async gather(
    query: string,
    options: LiteratureSearchOptions,
    sections: Map<number, LiteratureSection[]>
  ): Promise<{
    terms: string[]
    scans: Scans
    scored: ScoredChunk[]
    semantic: SemanticSearchStatus
  }> {
    const terms = queryWords(query)
    const status = this.semanticStatus()
    const semantic = this.deps.semantic
    const workIds = options.workIds?.() ?? null
    const model = semantic?.resolveModel() ?? null
    // 'pending' and 'error' allow a try; after a failure the worker restarts
    const blocked = status === 'unavailable-processing' || status === 'model-missing'
    const attempt =
      !!semantic && !!model && !blocked && workIds?.length !== 0 && !options.isCancelled?.()
    let failure: SemanticSearchStatus | null = null
    const failed = (error: unknown): null => {
      failure = semanticFailureStatus(error, () => this.userReason())
      return null
    }
    // Model start and loading of the vectors run next to the exact scan
    const embedding = attempt
      ? Promise.all([semantic.embedQuery(query), semantic.store.load(model.modelId)]).then(
          ([vector]) => vector,
          failed
        )
      : Promise.resolve(null)
    // The store is released when the search process stops; scoring it then
    // would find nothing and pass for a complete search
    const generation = semantic?.store.generation
    const released = (): boolean => semantic?.store.generation !== generation
    const [scans, vector] = await Promise.all([this.scan(terms, options, sections), embedding])

    let scored: ScoredChunk[] = []
    if (vector && !options.isCancelled?.()) {
      const current = options.workIds?.() ?? null
      try {
        // The last await: what follows reads the works again
        scored = await semantic!.store.score(vector, {
          threshold: options.threshold,
          documentIds: current ? new Set(current) : undefined,
          isCancelled: options.isCancelled
        })
      } catch (error) {
        failed(error)
      }
    }
    if (vector && !failure && released()) {
      const reason = this.userReason()
      failure = reason === null ? 'error' : semanticStatusOf(reason)
      scored = []
    }
    let result: SemanticSearchStatus
    if (options.isCancelled?.()) result = 'superseded'
    else if (failure) result = failure
    else if (blocked) result = status
    else if (!model) result = 'model-missing'
    else result = 'complete'
    return { terms, scans, scored, semantic: result }
  }

  /** Exact matches work by work, yielding in between. */
  private async scan(
    terms: string[],
    options: LiteratureSearchOptions,
    sections: Map<number, LiteratureSection[]>
  ): Promise<Scans> {
    const scans: Scans = { works: new Map(), df: terms.map(() => 0), count: 0, length: 0 }
    if (terms.length === 0) return scans
    const buffers = terms.map((t) => Buffer.from(t, 'utf-8'))
    const works = this.repo.searchWorks(options.workIds?.() ?? null)
    let sliceStart = performance.now()
    for (const work of works) {
      if (performance.now() - sliceStart >= LITERATURE_SCAN_YIELD_MS) {
        await yieldToLoop()
        if (options.isCancelled?.()) break
        sliceStart = performance.now()
      }
      const data = this.repo.scanData(work.id)
      if (!data) continue
      const scan = scanLiterature(data.norm, data.offsets, buffers)
      scans.count += scan.count
      scans.length += scan.length
      scan.df.forEach((n, i) => (scans.df[i] += n))
      if (scan.hits.length === 0) continue
      scans.works.set(work.id, { indexId: data.indexId, offsets: data.offsets, hits: scan.hits })
      // Parsed here, between two yields, not while the answer is built
      sections.set(data.indexId, this.repo.sections(data.indexId))
    }
    return scans
  }

  /**
   * Synchronous: reads the works in scope again and drops candidates of works
   * that are gone, no longer linked or indexed from another generation.
   */
  private collect(
    terms: string[],
    scans: Scans,
    scored: ScoredChunk[],
    options: LiteratureSearchOptions
  ): Collected {
    const works = this.repo.searchWorks(options.workIds?.() ?? null)
    const avgLength = scans.count > 0 ? scans.length / scans.count : 0
    const byMeaning = new Map<string, ScoredChunk[]>()
    for (const chunk of scored) {
      const list = byMeaning.get(chunk.sessionId)
      if (list) list.push(chunk)
      else byMeaning.set(chunk.sessionId, [chunk])
    }
    const matches: Match[] = []
    works.forEach((work, slot) => {
      const candidates = new Map<number, ChunkCandidate>()
      const candidate = (ord: number): ChunkCandidate => {
        let known = candidates.get(ord)
        if (!known) {
          known = {
            chunkId: slot * SLOT + ord,
            sessionId: work.id,
            field: 'body',
            ord,
            paraFrom: null,
            paraTo: null
          }
          candidates.set(ord, known)
        }
        return known
      }
      const scan = scans.works.get(work.id)
      if (scan && scan.indexId === work.indexId) {
        for (const hit of scan.hits) {
          const bm25 = literatureBm25(hit.tf, scan.offsets[hit.ord + 1] - scan.offsets[hit.ord], {
            df: scans.df,
            count: scans.count,
            avgLength
          })
          candidate(hit.ord).exact = { bm25 }
        }
      }
      if (work.indexId !== null) {
        // Best first; an exact section keeps its cosine in any place
        let kept = 0
        for (const chunk of byMeaning.get(work.id) ?? []) {
          if (!candidates.has(chunk.ord) && kept++ >= options.perWork * CANDIDATES_PER_HIT) continue
          candidate(chunk.ord).semantic = { cosine: chunk.cosine }
        }
      }
      const titles = options.titles ? titleHits(work, terms) : []
      if (candidates.size === 0 && titles.length === 0) return
      const match: Match = {
        work,
        titleHits: titles,
        candidates: [...candidates.values()],
        hasExact: false,
        maxCosine: null,
        bestBm25: null
      }
      for (const c of match.candidates) {
        if (c.exact) {
          match.hasExact = true
          match.bestBm25 = Math.min(match.bestBm25 ?? Number.POSITIVE_INFINITY, c.exact.bm25)
        }
        if (c.semantic) {
          match.maxCosine = Math.max(match.maxCosine ?? -1, c.semantic.cosine)
        }
      }
      matches.push(match)
    })
    return { matches: matches.sort(compareMatches), terms }
  }

  private sectionsOf(
    work: LiteratureSearchWork,
    cache: Map<number, LiteratureSection[]>
  ): LiteratureSection[] {
    if (work.indexId === null) return []
    let sections = cache.get(work.indexId)
    if (!sections) {
      sections = this.repo.sections(work.indexId)
      cache.set(work.indexId, sections)
    }
    return sections
  }

  private hitsOf(
    match: Match,
    perWork: number,
    cache: Map<number, LiteratureSection[]>
  ): Array<{ section: LiteratureSection; primary: ChunkCandidate }> {
    const sections = this.sectionsOf(match.work, cache)
    const known = match.candidates.filter((c) => sections[c.ord])
    return pickHits(known, perWork, (a, b) => sectionsShare(sections[a.ord], sections[b.ord])).map(
      (hit) => ({ section: sections[hit.primary.ord], primary: hit.primary })
    )
  }

  /**
   * The works in scope now and, of `matches`, those that are still there,
   * linked and indexed as before. Called synchronously after the last yield.
   */
  private recheck<T extends { work: LiteratureSearchWork }>(
    matches: T[],
    options: LiteratureSearchOptions
  ): { works: LiteratureSearchWork[]; valid: T[] } {
    const works = this.repo.searchWorks(options.workIds?.() ?? null)
    const indexIds = new Map(works.map((work) => [work.id, work.indexId]))
    return {
      works,
      valid: matches.filter((m) => indexIds.get(m.work.id) === m.work.indexId)
    }
  }

  private async results(
    { matches, terms }: Collected,
    options: LiteratureSearchOptions,
    cache: Map<number, LiteratureSection[]>
  ): Promise<LiteratureSearchResults> {
    const shown: Match[] = []
    let semanticOnly = 0
    let truncated = false
    for (const match of matches) {
      const byMeaningOnly = !match.hasExact && match.titleHits.length === 0
      if (
        shown.length >= options.maxWorks ||
        (byMeaningOnly && semanticOnly >= options.maxSemanticWorks)
      ) {
        truncated = true
        continue
      }
      if (byMeaningOnly) semanticOnly++
      shown.push(match)
    }
    const results: Array<{ work: LiteratureSearchWork; result: LiteratureWorkResult }> = []
    const pause = pauser()
    for (const match of shown) {
      await pause()
      const { work } = match
      const parts = new Map<number, string>()
      const partText = (ord: number): string => {
        let text = parts.get(ord)
        if (text === undefined) {
          text = this.repo.partText(work.id, work.textGen, ord)
          parts.set(ord, text)
        }
        return text
      }
      const body = this.hitsOf(match, options.perWork, cache)
        .map(({ section, primary }) =>
          bodyHit(section, work.textGen, primary.exact ? terms : [], partText)
        )
        .filter((hit): hit is LiteratureHit => hit !== null)
      if (body.length === 0 && match.titleHits.length === 0) continue
      const result: LiteratureWorkResult = {
        id: work.id,
        title: work.title,
        author: work.author,
        year: work.year,
        format: work.format,
        readability: literatureReadability(work),
        hits: [...match.titleHits, ...body]
      }
      results.push({ work, result })
    }
    const { works, valid } = this.recheck(results, options)
    return { works: valid.map((r) => r.result), truncated, coverage: this.coverageOf(works) }
  }

  private async hitRefs(
    { matches }: Collected,
    options: LiteratureSearchOptions,
    scope: LiteratureSearchScope,
    cache: Map<number, LiteratureSection[]>
  ): Promise<LiteratureHitRef[]> {
    const hits: Array<ReturnType<LiteratureSearch['hitsOf']>[number] & Pick<Match, 'work'>> = []
    const pause = pauser()
    for (const match of matches) {
      await pause()
      for (const hit of this.hitsOf(match, scope.perWork, cache)) {
        hits.push({ ...hit, work: match.work })
      }
    }
    return this.recheck(hits, options)
      .valid.sort((a, b) => compareChunks(a.primary, b.primary))
      .slice(0, scope.limit)
      .map(({ section, primary, work }) => ({
        workId: work.id,
        passages: passagesOf(section, work.textGen),
        kind: primary.exact ? 'exact' : 'semantic'
      }))
  }

  private isPending(work: LiteratureSearchWork, modelId: string | null): boolean {
    return isSearchPending({ ...work, indexed: work.indexId !== null }, modelId)
  }

  private coverageOf(works: LiteratureSearchWork[]): LiteratureCoverage {
    const modelId = this.modelId()
    const coverage = { total: works.length, pending: 0, unreadable: 0, partial: 0 }
    for (const work of works) {
      if (this.isPending(work, modelId)) {
        coverage.pending++
        continue
      }
      const readability = literatureReadability(work)
      if (work.textGen === 0 || readability === 'none') coverage.unreadable++
      else if (readability === 'partial') coverage.partial++
    }
    return coverage
  }
}

/**
 * The shown part of a section and its hit: with words, the part of the first
 * unit that contains one; by meaning, the part with most of the section's text.
 */
function bodyHit(
  section: LiteratureSection,
  gen: number,
  terms: string[],
  partText: (ord: number) => string
): LiteratureHit | null {
  const passages = passagesOf(section, gen)
  if (passages.length === 0) return null
  const textOf = ([part, start, end]: LiteratureUnitRef): string =>
    flatten(partText(part).slice(start, end))
  // The offset table only for units that contain a term, each at most once
  const found = new Map<LiteratureUnitRef, UnitMatch[]>()
  const matchesOf = (unit: LiteratureUnitRef): UnitMatch[] => {
    let matches = found.get(unit)
    if (!matches) {
      const text = textOf(unit)
      const normalized = normalizeSearchText(text)
      matches = terms.some((term) => normalized.includes(term)) ? findMatches(text, terms) : []
      found.set(unit, matches)
    }
    return matches
  }
  const matched = terms.length
    ? section.units.find((unit) => matchesOf(unit).length > 0)
    : undefined
  const share = (part: number): number =>
    section.units.reduce((sum, [p, s, e]) => sum + (p === part ? e - s : 0), 0)
  const passage = matched
    ? passages.find((p) => p.part === matched[0])!
    : passages.reduce((best, p) => (share(p.part) > share(best.part) ? p : best))

  const marks: UnitMatch[] = []
  if (terms.length) {
    for (const unit of section.units) {
      const [part, start] = unit
      if (part !== passage.part) continue
      for (const m of matchesOf(unit)) {
        marks.push({ start: start + m.start, end: start + m.end })
      }
    }
    marks.sort((a, b) => a.start - b.start || a.end - b.end)
  }
  const unique = marks.filter((m, i) => i === 0 || m.start !== marks[i - 1].start)

  const raw = partText(passage.part)
  const shown: LiteratureUnitRef = matched ?? [passage.part, passage.start, passage.end]
  const snippetText = textOf(shown)
  const snippetMatches = matched ? matchesOf(matched) : []
  const anchor = unique[0]?.start ?? passage.start
  let snippetEnd = Math.min(anchor + SEARCH_LITERATURE_ANCHOR_CHARS, raw.length)
  // Never half a surrogate pair
  if (/[\uD800-\uDBFF]/.test(raw.charAt(snippetEnd - 1))) snippetEnd--
  return {
    field: 'body',
    kind: terms.length ? 'exact' : 'semantic',
    snippet: buildSnippet(snippetText, snippetMatches),
    focus: { passage, marks: unique, snippet: raw.slice(anchor, snippetEnd) }
  }
}
