import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api'
import { joinTextItems } from '../../utils/pdf-text-join'
import { joinLines, keepsText, PAGE_NUMBER_LINE, type JoinLine } from './joinLines'

/** Baseline shift, relative to the font size, that starts a new line. */
const LINE_SHIFT = 0.6
const SIZE_TOLERANCE = 0.12

/** Position along and across the writing direction of the item. */
function position(item: TextItem): { x: number; up: number; size: number } {
  const [a, b, c, d, e, f] = item.transform
  const scale = Math.hypot(a, b)
  const ux = scale ? a / scale : 1
  const uy = scale ? b / scale : 0
  return { x: e * ux + f * uy, up: f * ux - e * uy, size: Math.hypot(c, d) || item.height || 1 }
}

function pageLines(items: ReadonlyArray<TextItem | TextMarkedContent>): JoinLine[] {
  const lines: JoinLine[] = []
  let current: TextItem[] = []
  /** Position of the longest item of the line, so superscripts do not decide. */
  let reference: { up: number; size: number; length: number } | null = null
  let x0 = Infinity

  const endLine = (): void => {
    const text = joinTextItems(current)
    if (text && reference) {
      const y1 = -reference.up
      lines.push({ text, x0, y0: y1 - reference.size, y1 })
    }
    current = []
    reference = null
    x0 = Infinity
  }

  for (const item of items) {
    if (!('str' in item)) continue
    const length = item.str.trim().length
    if (length > 0) {
      const at = position(item)
      if (reference && Math.abs(at.up - reference.up) > LINE_SHIFT * reference.size) endLine()
      if (!reference || length > reference.length) {
        reference = { up: at.up, size: at.size, length }
      }
      x0 = Math.min(x0, at.x)
    }
    current.push(item)
    if (item.hasEOL) endLine()
  }
  endLine()
  return lines
}

/**
 * Text of one PDF page as paragraphs, separated by `\n`. Page numbers in the
 * first and last line are left out; running heads and footnotes stay.
 */
export function pageParagraphs(items: ReadonlyArray<TextItem | TextMarkedContent>): string {
  const lines = pageLines(items)
  const dropped: string[] = []
  const kept = lines.filter((line, i) => {
    const pageNumber = (i === 0 || i === lines.length - 1) && PAGE_NUMBER_LINE.test(line.text)
    if (pageNumber) dropped.push(line.text)
    return !pageNumber
  })
  const result = joinLines(kept, { sizeTolerance: SIZE_TOLERANCE })
  const plain = joinTextItems(items)
  return keepsText(result, plain, dropped) ? result : plain
}
