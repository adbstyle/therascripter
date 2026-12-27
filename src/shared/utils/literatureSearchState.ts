import type { LiteratureSearchState } from '../types/Literature'

/**
 * Whether a work is still on its way into the search (#282 AC9). One rule for
 * the list, the coverage notice and the answers to AI applications.
 */

export interface LiteratureSearchRow {
  textGen: number
  buildPending: boolean
  /** An index row for the published text exists. */
  indexed: boolean
  vecDone: boolean
  /** Model of the vectors; null when there is nothing to vectorise. */
  vecModel: string | null
}

/** `modelId` null: no search model installed, vectors are not expected. */
export function isSearchPending(row: LiteratureSearchRow, modelId: string | null): boolean {
  if (row.buildPending) return true
  if (row.textGen === 0) return false
  if (!row.indexed) return true
  if (modelId === null) return false
  return !row.vecDone || (row.vecModel !== null && row.vecModel !== modelId)
}

export function literatureSearchState(
  row: LiteratureSearchRow & { wordCount: number },
  modelId: string | null
): LiteratureSearchState {
  if (isSearchPending(row, modelId)) return 'pending'
  return row.textGen === 0 || row.wordCount === 0 ? 'none' : 'ready'
}
