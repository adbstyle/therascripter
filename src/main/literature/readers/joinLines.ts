import { endsSentence } from '../../../shared/utils/literatureText'

/**
 * Joins the lines of a page into paragraphs. Used for the text layer of a PDF
 * and for recognised text. The rules are heuristics: an error costs a wrong
 * paragraph break, never text.
 */

/** Position of a line, y growing downwards, all values in the same unit. */
export interface JoinLine {
  text: string
  /** Left edge. */
  x0: number
  /** Top. The line height `y1 - y0` stands for the font size. */
  y0: number
  /** Baseline or bottom. */
  y1: number
  /** Half of a double page. */
  half?: number
}

/** A line that holds a page number and nothing else. */
export const PAGE_NUMBER_LINE = /^[-–—\s]*(\d{1,4}|[ivxlc]{1,7})[-–—\s]*$/

/** Line distance above which a new paragraph starts, in usual line distances. */
const PARAGRAPH_DISTANCE = 1.4
/** A fall this far is the start of another column. */
const COLUMN_DISTANCE = 10
/** A line this far above the one before (in line heights) starts another column. */
const COLUMN_RISE = 0.5
const MIN_INDENT = 0.8
const MAX_INDENT = 4
const MIN_KEPT_SHARE = 0.98

const HYPHENATED = /[a-zäöüß]-$/
const LOWERCASE_START = /^\p{Ll}/u
/** «Ein- und Ausgang»: here the hyphen belongs to the text. */
const SUSPENDED_HYPHEN = /^(und|oder|sowie|bzw\.)(?!\p{L})/u

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Whether the word at the end of `text` goes on at the start of `next`. */
export function breaksWord(text: string, next: string): boolean {
  return HYPHENATED.test(text) && LOWERCASE_START.test(next) && !SUSPENDED_HYPHEN.test(next)
}

function append(paragraph: string, next: string): string {
  if (breaksWord(paragraph, next)) {
    return paragraph.slice(0, -1) + next
  }
  return `${paragraph} ${next}`
}

export function joinLines(
  lines: readonly JoinLine[],
  { sizeTolerance }: { sizeTolerance: number }
): string {
  const distances = lines.slice(1).map((line, i) => line.y1 - lines[i].y1)
  const pitch = median(distances.filter((distance) => distance > 0)) ?? Infinity

  const paragraphs: string[] = []
  let leftEdge = 0
  lines.forEach((line, i) => {
    const prev = lines[i - 1]
    if (!prev) {
      paragraphs.push(line.text)
      leftEdge = line.x0
      return
    }
    const size = line.y1 - line.y0
    const prevSize = prev.y1 - prev.y0
    const distance = line.y1 - prev.y1
    const otherColumn =
      line.half !== prev.half ||
      distance < -COLUMN_RISE * size ||
      distance > COLUMN_DISTANCE * pitch
    const sentenceEnded = endsSentence(prev.text)
    const indent = line.x0 - leftEdge

    const startsParagraph =
      Math.abs(size - prevSize) > sizeTolerance * Math.min(size, prevSize) ||
      (otherColumn
        ? sentenceEnded
        : distance > PARAGRAPH_DISTANCE * pitch ||
          (sentenceEnded && indent >= MIN_INDENT * size && indent <= MAX_INDENT * size))

    if (startsParagraph) paragraphs.push(line.text)
    else paragraphs[paragraphs.length - 1] = append(paragraphs[paragraphs.length - 1], line.text)

    leftEdge = startsParagraph || otherColumn ? line.x0 : Math.min(leftEdge, line.x0)
  })
  return paragraphs.join('\n')
}

/** Characters that joining lines must not change. */
function countKept(text: string): number {
  return text.replace(/[\s-]/g, '').length
}

/**
 * Safety net: whether `result` holds the text of `source`, apart from the lines
 * in `dropped` (page numbers), white space and hyphens.
 */
export function keepsText(
  result: string,
  source: string,
  dropped: readonly string[] = []
): boolean {
  const expected = countKept(source) - countKept(dropped.join(''))
  return countKept(result) >= MIN_KEPT_SHARE * expected
}
