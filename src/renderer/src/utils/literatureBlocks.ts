import { joinAcrossParts, literatureParagraphs } from '../../../shared/utils/literatureText'
import {
  findNormalizedRanges,
  normalizeSearchText,
  normalizeWithMap
} from '../../../shared/utils/search-normalize'
import type {
  LiteratureFocus,
  LiteratureFormat,
  LiteraturePassage,
  LiteratureText,
  LiteratureTextPart
} from '../../../shared/types/Literature'

/**
 * The text of a work as the reader shows it (#278): paragraphs, joined across
 * page breaks, and gaps where text is missing. Display only: offsets always
 * refer to the text of one part, so hits and the table of contents find their
 * place.
 */

export interface ReaderSegment {
  /** `ord` of the part. */
  part: number
  /** Offsets in the text of the part; a removed hyphen lies outside. */
  start: number
  end: number
  text: string
  /** Shown before this segment when it continues the one before. */
  separator: '' | ' '
}

export type ReaderBlock =
  | { kind: 'paragraph'; key: string; segments: ReaderSegment[] }
  /** `count` parts without text, `firstPart` to `lastPart`. */
  | { kind: 'gap'; key: string; count: number; firstPart: number; lastPart: number }

type ParagraphBlock = Extract<ReaderBlock, { kind: 'paragraph' }>

/**
 * Kept short text of a missing part is shown and followed by the gap; such a
 * part is never joined with its neighbours. A part without text that is not
 * missing (a blank page) does not interrupt a paragraph.
 */
export function buildReaderBlocks(
  parts: LiteratureTextPart[],
  format: LiteratureFormat
): ReaderBlock[] {
  const blocks: ReaderBlock[] = []
  let gap: number[] = []
  /** Paragraph the next part may continue. */
  let open: ParagraphBlock | null = null

  const closeGap = (): void => {
    if (gap.length === 0) return
    const firstPart = gap[0]
    blocks.push({
      kind: 'gap',
      key: `g:${firstPart}`,
      count: gap.length,
      firstPart,
      lastPart: gap[gap.length - 1]
    })
    gap = []
  }

  for (const part of parts) {
    const paragraphs = literatureParagraphs(part.text)
    if (paragraphs.length > 0) closeGap()
    if (part.missing) open = null

    paragraphs.forEach((paragraph, index) => {
      const segment: ReaderSegment = { part: part.ord, ...paragraph, separator: '' }
      if (index === 0 && open) {
        const last = open.segments[open.segments.length - 1]
        const join = joinAcrossParts(last.text, paragraph.text, format)
        if (join.separator !== '\n') {
          if (join.dropHyphen) {
            last.end -= 1
            last.text = last.text.slice(0, -1)
          }
          segment.separator = join.separator
          open.segments.push(segment)
          return
        }
      }
      open = { kind: 'paragraph', key: `p:${part.ord}:${paragraph.start}`, segments: [segment] }
      blocks.push(open)
    })

    if (part.missing) {
      gap.push(part.ord)
      open = null
    }
  }
  closeGap()
  return blocks
}

/**
 * Block that holds the offset of a part, or the next one after it (the part has
 * no text). Behind the end the last block; -1 without blocks.
 */
export function blockIndexAt(blocks: ReaderBlock[], part: number, offset: number): number {
  const index = blocks.findIndex((block) =>
    block.kind === 'gap'
      ? block.lastPart >= part
      : block.segments.some(
          (segment) => segment.part > part || (segment.part === part && segment.end >= offset)
        )
  )
  return index === -1 ? blocks.length - 1 : index
}

export function paragraphBlockText(block: ParagraphBlock): string {
  return block.segments.map((segment) => segment.separator + segment.text).join('')
}

/** For the clipboard: paragraphs separated by an empty line, gaps left out. */
export function blocksPlainText(blocks: ReaderBlock[]): string {
  return blocks
    .flatMap((block) => (block.kind === 'paragraph' ? [paragraphBlockText(block)] : []))
    .join('\n\n')
}

export interface ResolvedFocus {
  passage: LiteraturePassage
  marks: { start: number; end: number }[]
}

/**
 * Where a search hit lies in the loaded text. For the generation it was found
 * in the offsets hold; otherwise the snippet is searched, first in the same
 * part, then in the whole work. null: the place is gone.
 */
export function resolveLiteratureFocus(
  text: LiteratureText,
  focus: LiteratureFocus
): ResolvedFocus | null {
  const { passage, marks, snippet } = focus
  if (passage.gen === text.gen) {
    return text.parts.some((part) => part.ord === passage.part) ? { passage, marks } : null
  }

  const needle = normalizeSearchText(snippet)
  const samePart = text.parts.filter((part) => part.ord === passage.part)
  const otherParts = text.parts.filter((part) => part.ord !== passage.part)
  for (const part of [...samePart, ...otherParts]) {
    const [found] = findNormalizedRanges(normalizeWithMap(part.text), needle)
    if (!found) continue
    // The snippet starts at the first mark, so marks inside it move with it.
    const shift = marks.length > 0 ? found.start - marks[0].start : 0
    return {
      passage: { gen: text.gen, part: part.ord, start: found.start, end: found.end },
      marks: marks
        .map((mark) => ({ start: mark.start + shift, end: mark.end + shift }))
        .filter((mark) => mark.start >= found.start && mark.end <= found.end)
    }
  }
  return null
}

export interface BlockHighlight {
  /** Exact words, offsets in the text of the block. */
  marks: { start: number; end: number }[]
  /** Bar beside the paragraph: a hit by meaning. */
  bar: boolean
}

/**
 * What a hit highlights, by block index: the exact words, or for a hit by
 * meaning every paragraph of its passage.
 */
export function focusHighlights(
  blocks: ReaderBlock[],
  { passage, marks }: ResolvedFocus
): Map<number, BlockHighlight> {
  const bar = marks.length === 0
  const ranges = bar ? [passage] : marks
  const highlights = new Map<number, BlockHighlight>()
  blocks.forEach((block, index) => {
    if (block.kind !== 'paragraph') return
    const found: BlockHighlight['marks'] = []
    let touched = false
    let position = 0
    for (const segment of block.segments) {
      position += segment.separator.length
      if (segment.part === passage.part) {
        for (const range of ranges) {
          const start = Math.max(range.start, segment.start)
          const end = Math.min(range.end, segment.end)
          if (end <= start) continue
          touched = true
          if (!bar) {
            found.push({
              start: position + start - segment.start,
              end: position + end - segment.start
            })
          }
        }
      }
      position += segment.text.length
    }
    if (touched) highlights.set(index, { marks: found.sort((a, b) => a.start - b.start), bar })
  })
  return highlights
}
