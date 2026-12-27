import type { LiteratureFormat, LiteratureReadability } from '../types/Literature'

/**
 * Text of a work (Epic #193): plain text, paragraphs separated by exactly one
 * `\n`. Used by the main process and the renderer, so that the reader, the
 * search and the output to AI applications treat the text the same way.
 */

const LIGATURES = /[\uFB00-\uFB06]/g
/** Soft hyphen, zero-width characters, word joiner, byte order mark. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g
/** Control characters that are not white space. */
const CONTROL = /(?![\t\n\v\f\r])\p{Cc}/gu
const LONE_SURROGATE = /\p{Cs}/gu

/** Idempotent. Applied to every result of a reader or recogniser. */
export function cleanLiteratureText(raw: string): string {
  return raw
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n')
    .replace(LIGATURES, (ligature) => ligature.normalize('NFKC'))
    .replace(INVISIBLE, '')
    .replace(CONTROL, '')
    .replace(LONE_SURROGATE, '')
    .normalize('NFC')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
}

export interface LiteratureParagraph {
  /** UTF-16 offsets inside the part's text. */
  start: number
  end: number
  text: string
}

export function literatureParagraphs(text: string): LiteratureParagraph[] {
  if (text === '') return []
  let start = 0
  return text.split('\n').map((paragraph) => {
    const result = { start, end: start + paragraph.length, text: paragraph }
    start = result.end + 1
    return result
  })
}

/** Offset of paragraph `para` (0-based) in the text; clamped to the existing paragraphs. */
export function paragraphOffset(text: string, para: number): number {
  const paragraphs = literatureParagraphs(text)
  const index = Math.min(Math.max(para, 0), paragraphs.length - 1)
  return paragraphs[index]?.start ?? 0
}

/** Ends a sentence, optionally followed by closing quotes or brackets. */
const SENTENCE_END = /[.!?…:]["'»«“”’)\]]*$/
const LOWERCASE_START = /^\p{Ll}/u
const HYPHENATED = /[a-zäöüß]-$/

export function endsSentence(text: string): boolean {
  return SENTENCE_END.test(text)
}

/** Whether `next` continues the paragraph `prev` across a page break. */
export function continuesPrevious(prev: string, next: string): boolean {
  return !endsSentence(prev) && LOWERCASE_START.test(next)
}

export interface LiteratureJoin {
  /** Remove the last character of `prev` in the joined output. */
  dropHyphen: boolean
  separator: '' | ' ' | '\n'
}

/**
 * How the last paragraph of a part and the first of the next one are joined in
 * an output. Display logic only, never stored, so offsets stay valid. In an
 * EPUB a new section is a new chapter.
 */
export function joinAcrossParts(
  prev: string,
  next: string,
  format: LiteratureFormat
): LiteratureJoin {
  if (format === 'epub' || !continuesPrevious(prev, next)) {
    return { dropHyphen: false, separator: '\n' }
  }
  return HYPHENATED.test(prev)
    ? { dropHyphen: true, separator: '' }
    : { dropHyphen: false, separator: ' ' }
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '').length
}

/**
 * One rule for list, reader and AI output. `wordCount` counts the words of
 * parts with text only, so 0 means that no part has text. null while the first
 * text is still being built.
 */
export function literatureReadability(work: {
  textGen: number
  buildPending: boolean
  wordCount: number
  textlessCount: number
  failedCount: number
}): LiteratureReadability | null {
  if (work.textGen === 0 && work.buildPending) return null
  if (work.wordCount === 0) return 'none'
  return work.textlessCount + work.failedCount > 0 ? 'partial' : 'full'
}
