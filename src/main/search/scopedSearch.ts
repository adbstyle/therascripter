import type Database from 'better-sqlite3'
import { LiteratureLinkRepository } from '../db/repositories/LiteratureLinkRepository'
import {
  SEARCH_LITERATURE_HITS_IN_WORK,
  SEARCH_LITERATURE_HITS_PER_WORK,
  SEARCH_LITERATURE_MAX_SEMANTIC_WORKS,
  SEARCH_LITERATURE_MAX_WORKS,
  SEARCH_LITERATURE_THRESHOLD,
  SEARCH_LITERATURE_WORK_THRESHOLD
} from '../../shared/search-config'
import type {
  LiteratureSearchResults,
  SearchQueryInput,
  SearchQueryResult,
  SearchScope,
  SemanticSearchStatus
} from '../../shared/types/Search'
import { LiteratureSearch, type LiteratureSearchOptions } from './LiteratureSearch'
import { SearchService, type SemanticQueryOptions } from './SearchService'
import type { SearchRuntime } from './searchRuntime'

/**
 * Dispatch of `search:query` and `search:semantic` by scope: entries (all,
 * dossier) and Fachliteratur (library, work, dossier). The text of a request is
 * embedded once. Every query holds the vector phase of the literature back.
 */

export interface ScopedSearch {
  /** Synchronous for scope `all`. */
  query(
    input: SearchQueryInput,
    options?: SemanticQueryOptions
  ): SearchQueryResult | Promise<SearchQueryResult>
  semantic(input: SearchQueryInput, options?: SemanticQueryOptions): Promise<SearchQueryResult>
}

export type ScopedSearchRuntime = Pick<SearchRuntime, 'semanticDeps' | 'literatureStore'> & {
  worker: Pick<SearchRuntime['worker'], 'touchUserSearch'>
}

type LiteratureScope = Exclude<SearchScope, { kind: 'all' }>

const EMPTY: LiteratureSearchResults = {
  works: [],
  truncated: false,
  coverage: { total: 0, pending: 0, unreadable: 0, partial: 0 }
}

export function createScopedSearch(
  db: Database.Database,
  runtime: ScopedSearchRuntime | null
): ScopedSearch {
  const links = new LiteratureLinkRepository(db)

  /** The entry search and the literature search of one request. */
  function searches(): { entries: SearchService; literature: LiteratureSearch } {
    if (!runtime) {
      return { entries: new SearchService(db), literature: new LiteratureSearch({ db }) }
    }
    const { semanticDeps } = runtime
    let embedding: Promise<Float32Array> | null = null
    let embedded = ''
    const embedQuery = (text: string): Promise<Float32Array> => {
      if (!embedding || embedded !== text) {
        embedded = text
        embedding = semanticDeps.embedQuery(text)
      }
      return embedding
    }
    const shared = { ...semanticDeps, embedQuery }
    return {
      entries: new SearchService(db, { semantic: shared }),
      literature: new LiteratureSearch({
        db,
        semantic: { ...shared, store: runtime.literatureStore }
      })
    }
  }

  function optionsFor(
    scope: LiteratureScope,
    { isSuperseded }: SemanticQueryOptions
  ): LiteratureSearchOptions {
    const base = {
      titles: false,
      perWork: SEARCH_LITERATURE_HITS_PER_WORK,
      maxWorks: SEARCH_LITERATURE_MAX_WORKS,
      maxSemanticWorks: SEARCH_LITERATURE_MAX_SEMANTIC_WORKS,
      threshold: SEARCH_LITERATURE_THRESHOLD,
      isCancelled: isSuperseded
    }
    switch (scope.kind) {
      case 'library':
        return { ...base, workIds: null, titles: true }
      case 'dossier':
        return { ...base, workIds: () => links.workIdsInDossier(scope.dossierId) }
      case 'work':
        return {
          ...base,
          workIds: () => [scope.workId],
          perWork: SEARCH_LITERATURE_HITS_IN_WORK,
          maxWorks: 1,
          threshold: SEARCH_LITERATURE_WORK_THRESHOLD
        }
      default: {
        const unknown: never = scope
        throw new Error(`Unknown search scope: ${String(unknown)}`)
      }
    }
  }

  /** A failing literature search never costs the hits of the dossier. */
  function withoutLiterature(
    literature: LiteratureSearch,
    options: LiteratureSearchOptions,
    error: unknown
  ): LiteratureSearchResults {
    console.error('[Search] Literature search failed:', (error as Error)?.name)
    try {
      return { ...EMPTY, coverage: literature.coverage(options.workIds?.() ?? null) }
    } catch {
      return EMPTY
    }
  }

  const literatureOnly = (
    input: SearchQueryInput,
    literature: LiteratureSearchResults,
    semantic: SemanticSearchStatus
  ): SearchQueryResult => ({
    requestId: input.requestId,
    dossiers: [],
    results: [],
    truncated: false,
    semantic,
    literature
  })

  return {
    query(input, options = {}) {
      runtime?.worker.touchUserSearch()
      const { entries, literature } = searches()
      const { scope } = input
      if (scope.kind === 'all') return entries.query(input)
      const search = optionsFor(scope, options)
      if (scope.kind !== 'dossier') {
        const status = literature.semanticStatus()
        return literature
          .find(input.query, search)
          .then((found) => literatureOnly(input, found, status))
      }
      // Literature first: the entries are then read with no `await` before the
      // answer, so nothing deleted or unassigned meanwhile is in it
      return literature
        .find(input.query, search)
        .catch((error) => withoutLiterature(literature, search, error))
        .then((found) => ({ ...entries.query(input), literature: found }))
    },

    async semantic(input, options = {}) {
      runtime?.worker.touchUserSearch()
      const { entries, literature } = searches()
      const { scope } = input
      if (scope.kind === 'all') return entries.semantic(input, options)
      const search = optionsFor(scope, options)
      if (scope.kind !== 'dossier') {
        const answer = await literature.findAll(input.query, search)
        return literatureOnly(input, answer.literature, answer.semantic)
      }
      const [hits, answer] = await Promise.all([
        entries.semantic(input, options),
        literature.findAll(input.query, search).catch((error) => ({
          literature: withoutLiterature(literature, search, error),
          semantic: 'error' as const
        }))
      ])
      return {
        ...hits,
        // The entries waited for the literature: read once more
        results: entries.stillShown(hits.results, scope),
        literature: answer.literature,
        semantic: hits.semantic === 'complete' ? answer.semantic : hits.semantic
      }
    }
  }
}
