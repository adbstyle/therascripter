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
