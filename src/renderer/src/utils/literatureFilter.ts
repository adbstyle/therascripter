import { normalizeDossierKey } from '../../../shared/utils/dossier-normalize'
import type { LiteratureRef } from '../../../shared/types/Literature'

/** Filter of works by title, author and year, for the pickers (#279). */

export interface PreparedWork<T extends LiteratureRef = LiteratureRef> {
  item: T
  fields: string[]
}

/** Normalises every work once per list; typing only compares. */
export function prepareLiteratureFilter<T extends LiteratureRef>(items: T[]): PreparedWork<T>[] {
  return items.map((item) => ({
    item,
    fields: [item.title, item.author, item.year === null ? '' : String(item.year)].map(
      normalizeDossierKey
    )
  }))
}

/**
 * Every word of the query must occur in title, author or year (case and
 * spelling of umlauts do not matter). The order of the list is kept.
 */
export function filterLiterature<T extends LiteratureRef>(
  prepared: PreparedWork<T>[],
  query: string
): T[] {
  const words = normalizeDossierKey(query).split(/\s+/).filter(Boolean)
  return prepared
    .filter(({ fields }) => words.every((word) => fields.some((field) => field.includes(word))))
    .map(({ item }) => item)
}
