import { MAX_LITERATURE_META_CHARS } from '../../../shared/literature-config'
import { cleanLiteratureText } from '../../../shared/utils/literatureText'

/** What the tables of contents of both formats have in common. */

export const MAX_TOC_ENTRIES = 5_000
export const MAX_TOC_LEVEL = 9

/** One line, at most as long as a title of a work. */
export const tocTitle = (raw: string): string =>
  cleanLiteratureText(raw.replace(/[\s\u0085]+/g, ' '))
    .slice(0, MAX_LITERATURE_META_CHARS)
    .trim()

/**
 * Levels of a table of contents once entries are dropped: whatever stood below a
 * dropped entry moves up one level per dropped ancestor, so that it does not
 * hang under the entry before. `items` are all entries in reading order; the
 * result has one level per item, at most `MAX_TOC_LEVEL`.
 */
export function promotedLevels(items: readonly { level: number; dropped: boolean }[]): number[] {
  const open: { level: number; gone: number }[] = []
  return items.map(({ level, dropped }) => {
    while (open.length > 0 && open[open.length - 1].level >= level) open.pop()
    const gone = open.at(-1)?.gone ?? 0
    open.push({ level, gone: dropped ? gone + 1 : gone })
    return Math.min(level - gone, MAX_TOC_LEVEL)
  })
}
