import { normalizeSearchText } from '../../shared/utils/search-normalize'
import { LITERATURE_SLICE_CHARS } from '../../shared/search-config'
import { buildChunks, splitTurn, type SearchUnit } from './chunker'

/**
 * Sections of a work for the search (#282). One part (PDF page or EPUB
 * section) counts as one paragraph, then the chunker of the sessions applies:
 * the search quality was measured that way. Sections may cross part borders,
 * paragraphs are not joined across them.
 */

/** Part (`ord`) and range `[start, end)` in its text, UTF-16. */
export type LiteratureUnitRef = [part: number, start: number, end: number]

export interface LiteratureSection {
  units: LiteratureUnitRef[]
}

export interface BuiltLiteratureIndex {
  sections: LiteratureSection[]
  /** Byte start of each section in `norm`, last value = length of `norm`. */
  offsets: Uint32Array
  /** Normalised text, units joined by a space, every section ended by `\n`. */
  norm: Buffer
}

/** Same length as the part text, so offsets stay valid. */
function flatten(text: string): string {
  return text.replace(/\n/g, ' ')
}

/**
 * Ranges of the slices of a long part, cut after the last line break (or
 * space) that fits, so that no synchronous step grows with the part.
 */
function sliceRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  let start = 0
  while (text.length - start > LITERATURE_SLICE_CHARS) {
    const window = text.slice(start, start + LITERATURE_SLICE_CHARS)
    const cut = Math.max(window.lastIndexOf('\n'), -1)
    const at = cut >= 0 ? cut : window.lastIndexOf(' ')
    const end = at > 0 ? start + at + 1 : start + LITERATURE_SLICE_CHARS
    ranges.push([start, end])
    start = end
  }
  ranges.push([start, text.length])
  return ranges
}

/** The units of a part, one slice per step. */
export function* literatureUnitSlices(part: {
  ord: number
  text: string
}): Generator<SearchUnit[], void, void> {
  for (const [from, to] of sliceRanges(part.text)) {
    const units: SearchUnit[] = []
    const slice = flatten(part.text.slice(from, to))
    for (const [s, e] of splitTurn(slice)) {
      const text = slice.slice(s, e)
      units.push({
        p: part.ord,
        s: from + s,
        e: from + e,
        text,
        words: text.match(/\S+/g)?.length ?? 0,
        speaker: 'Bericht'
      })
    }
    yield units
  }
}

export function literatureUnits(part: { ord: number; text: string }): SearchUnit[] {
  return [...literatureUnitSlices(part)].flat()
}

export interface LiteratureChunk {
  section: LiteratureSection
  texts: string[]
}

export function literatureChunks(units: SearchUnit[]): LiteratureChunk[] {
  return buildChunks(units).map((chunk) => ({
    section: { units: chunk.units.map((u): LiteratureUnitRef => [u.p, u.s, u.e]) },
    texts: chunk.units.map((u) => u.text)
  }))
}

/** One section of the normalised blob. */
export function normalizeSection(texts: string[]): Buffer {
  return Buffer.from(`${texts.map(normalizeSearchText).join(' ')}\n`, 'utf-8')
}

export function assembleLiteratureIndex(
  sections: LiteratureSection[],
  normalized: Buffer[]
): BuiltLiteratureIndex {
  const offsets = new Uint32Array(normalized.length + 1)
  normalized.forEach((buffer, i) => (offsets[i + 1] = offsets[i] + buffer.length))
  return { sections, offsets, norm: Buffer.concat(normalized) }
}

export function buildLiteratureIndex(units: SearchUnit[]): BuiltLiteratureIndex {
  const chunks = literatureChunks(units)
  return assembleLiteratureIndex(
    chunks.map((c) => c.section),
    chunks.map((c) => normalizeSection(c.texts))
  )
}

/** Text for the search model: «Bericht: …» per unit, as measured. */
export function literatureEmbeddingText(
  section: LiteratureSection,
  partText: (ord: number) => string
): string {
  return section.units
    .map(([part, start, end]) => `Bericht: ${flatten(partText(part).slice(start, end))}`)
    .join('\n')
}
