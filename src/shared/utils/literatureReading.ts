import type { LiteratureFormat } from '../types/Literature'
import { joinAcrossParts } from './literatureText'

/**
 * The text of a work as one string (#284), for AI applications: the parts
 * joined as the reader joins them. A part that is missing keeps its short text
 * and is never joined with its neighbours; a blank page does not interrupt a
 * paragraph. Display only: offsets of hits refer to the text of one part and are
 * mapped with `starts`.
 */

export interface ReadingPart {
  ord: number
  text: string
  /** Part without usable text (textless or failed). */
  missing: boolean
}

export interface ReadingStart {
  ord: number
  /** Where the text of the part begins in the joined text. */
  at: number
  /** Its length there, without a removed hyphen. */
  length: number
}

export function buildReadingText(
  parts: readonly ReadingPart[],
  format: LiteratureFormat
): { text: string; starts: ReadingStart[] } {
  let text = ''
  const starts: ReadingStart[] = []
  /** Text of the last part, if the next one may continue it. */
  let open: string | null = null

  for (const part of parts) {
    if (part.missing) open = null
    if (part.text !== '') {
      if (text !== '') {
        const join = open === null ? null : joinAcrossParts(open, part.text, format)
        if (join?.dropHyphen) {
          text = text.slice(0, -1)
          starts[starts.length - 1].length -= 1
        }
        text += join ? join.separator : '\n'
      }
      starts.push({ ord: part.ord, at: text.length, length: part.text.length })
      text += part.text
      open = part.missing ? null : part.text
    }
  }
  return { text, starts }
}

/** Position of an offset of a part in the joined text; null: the part has no text. */
export function readingOffset(
  starts: readonly ReadingStart[],
  ord: number,
  offset: number
): number | null {
  const start = starts.find((entry) => entry.ord === ord)
  return start ? start.at + Math.min(offset, start.length) : null
}
