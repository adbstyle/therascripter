import { joinLines, keepsText, PAGE_NUMBER_LINE } from '../readers/joinLines'
import { orderPage, type OcrPage, type PlacedLine } from './readingOrder'

/**
 * The height of a recognised line depends on its letters, so it says far less
 * about the font size than the text layer of a PDF does.
 */
const OCR_SIZE_TOLERANCE = 0.35

/**
 * A page without text and with less ink than this is blank. Measured on generated
 * scans: noise, black border and show-through 0, a single page number 0.0002,
 * one line of a dedication 0.0012.
 */
export const BLANK_INK_MAX = 0.001

/** Joins the pieces that stand side by side, so that they count as one line. */
function joinRows(lines: PlacedLine[]): PlacedLine[] {
  const result: PlacedLine[] = []
  for (const line of lines) {
    const prev = result[result.length - 1]
    const sameRow =
      prev !== undefined &&
      prev.half === line.half &&
      line.x0 >= prev.x1 &&
      Math.abs(line.y0 + line.y1 - prev.y0 - prev.y1) <
        Math.min(line.y1 - line.y0, prev.y1 - prev.y0)
    if (sameRow) {
      result[result.length - 1] = { ...prev, text: `${prev.text} ${line.text}`, x1: line.x1 }
    } else {
      result.push(line)
    }
  }
  return result
}

/** Leaves out a page number in the first or last line of each half. */
function dropPageNumbers(lines: PlacedLine[]): { kept: PlacedLine[]; dropped: string[] } {
  const dropped: string[] = []
  const kept = lines.filter((line, i) => {
    const atEdge = lines[i - 1]?.half !== line.half || lines[i + 1]?.half !== line.half
    const pageNumber = atEdge && PAGE_NUMBER_LINE.test(line.text)
    if (pageNumber) dropped.push(line.text)
    return !pageNumber
  })
  return { kept, dropped }
}

/** Text of a recognised page as paragraphs, and whether the page is blank. */
export function recognizedText(page: OcrPage): { text: string; blank: boolean } {
  const lines = joinRows(orderPage(page).filter((line) => line.text.trim() !== ''))
  const { kept, dropped } = dropPageNumbers(lines)
  const joined = joinLines(kept, { sizeTolerance: OCR_SIZE_TOLERANCE })
  const plain = lines.map((line) => line.text).join(' ')
  const text = keepsText(joined, plain, dropped) ? joined : plain
  return { text, blank: text === '' && page.ink < BLANK_INK_MAX }
}
