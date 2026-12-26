import { escapeRegExp } from '../../shared/utils/escapeRegExp'
import {
  normalizeSearchText,
  normalizeWithMap,
  originalEnd
} from '../../shared/utils/search-normalize'
import { cleanText, foldApostrophes } from './aiRedaction'
import { entryBody, pageAt } from './aiReadFormat'
import type { AiReadableEntry } from './AiReadService'

/** Wortlautsuche im bereits geschwärzten Text eines Eintrags, nie im Suchindex (#262 PC 1). */

export interface TextRange {
  start: number
  end: number
}
export type AiMatcher = (text: string) => TextRange[]

export interface AiPlaces {
  inTitle: boolean
  excerpts: { field: 'summary' | 'transcript'; page: number; text: string }[]
  /** Fundstellen ohne eigenen Ausschnitt; pages aufsteigend, ohne Doppelte. */
  more: { count: number; pages: number[] }
}

const SUMMARY_EXCERPTS = 1
const TRANSCRIPT_EXCERPTS = 3
/** Zeichen vor und nach dem Fund; bis zum nächsten Leerraum höchstens SNAP mehr. */
const AROUND = 120
const SNAP = 40
const PLACEHOLDER = /\[[^[\]\n]{1,80}\]/g

/** Apostroph- und Strichvarianten zählen als eine; die Länge bleibt gleich. */
const fold = (text: string): string => foldApostrophes(text).replace(/[\u2010-\u2015\u2212]/g, '-')

/** null: zu kurz oder ohne Buchstaben und Ziffer. */
export function createMatcher(query: string): AiMatcher | null {
  const needle = fold(normalizeSearchText(cleanText(query))).trim()
  if (needle.length < 2 || !/[\p{L}\p{N}]/u.test(needle)) return null
  const pattern = new RegExp(needle.split(/\s+/).map(escapeRegExp).join('\\s+'), 'gu')
  return (text) => {
    const haystack = normalizeWithMap(text)
    return [...fold(haystack.normalized).matchAll(pattern)].map((found) => ({
      start: haystack.toOriginal[found.index],
      end: originalEnd(haystack, found.index + found[0].length)
    }))
  }
}

const isSpace = (char: string): boolean => /\s/.test(char)
/** Zwischen den zwei Hälften eines Emojis. */
const splitsPair = (text: string, at: number): boolean =>
  /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1))

/** Umgebung eines Fundes, ohne Wort, Platzhalter oder Emoji zu zerschneiden. */
export function excerptRange(text: string, match: TextRange): TextRange {
  let start = Math.max(0, match.start - AROUND)
  let end = Math.min(text.length, match.end + AROUND)
  for (let i = 0; i < SNAP && start > 0 && !isSpace(text[start - 1]); i++) start--
  for (let i = 0; i < SNAP && end < text.length && !isSpace(text[end]); i++) end++
  for (const found of text.matchAll(PLACEHOLDER)) {
    const from = found.index
    const to = from + found[0].length
    if (from < start && start < to) start = from
    if (from < end && end < to) end = to
  }
  if (start > 0 && splitsPair(text, start)) start--
  if (end < text.length && splitsPair(text, end)) end++
  return { start, end }
}

function excerptText(text: string, { start, end }: TextRange): string {
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '… ' : ''}${body}${end < text.length ? ' …' : ''}`
}

/** Titel, Zusammenfassung und Transkript getrennt; null: kein Fund. */
export function findPlaces(view: AiReadableEntry, match: AiMatcher): AiPlaces | null {
  const inTitle = match(view.title).length > 0
  const summary = view.summary ?? ''
  const inSummary = match(summary)
  const inTranscript = match(view.transcript)
  if (!inTitle && inSummary.length === 0 && inTranscript.length === 0) return null

  const { pages, summaryStart, transcriptStart } = entryBody(view)
  const excerpts: AiPlaces['excerpts'] = []
  const morePages = new Set<number>()
  let count = 0
  const collect = (
    field: 'summary' | 'transcript',
    text: string,
    found: TextRange[],
    offset: number,
    limit: number
  ): void => {
    let shown = 0
    let last: TextRange | null = null
    for (const range of found) {
      if (last && range.start >= last.start && range.end <= last.end) continue
      const page = pageAt(pages, offset + range.start)
      if (shown < limit) {
        last = excerptRange(text, range)
        excerpts.push({ field, page, text: excerptText(text, last) })
        shown++
      } else {
        count++
        morePages.add(page)
      }
    }
  }
  collect('summary', summary, inSummary, summaryStart, SUMMARY_EXCERPTS)
  collect('transcript', view.transcript, inTranscript, transcriptStart, TRANSCRIPT_EXCERPTS)
  return {
    inTitle,
    excerpts,
    more: { count, pages: [...morePages].sort((a, b) => a - b) }
  }
}
