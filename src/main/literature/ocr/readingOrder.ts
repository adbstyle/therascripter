/**
 * Puts the recognised lines of a scanned page into reading order. Vision returns
 * them in no usable order; this works from the line boxes alone: straighten,
 * split joined lines, separate the two pages of a double page, take out running
 * head and foot, then cut into columns.
 */

import { breaksWord } from '../readers/joinLines'

export interface OcrLine {
  text: string
  /** Top left, top right, bottom right, bottom left as x,y in 0–1, origin bottom left. */
  quad: number[]
  /** Horizontal extent (0–1) of each word of `text`; empty when unknown. */
  words: [number, number][]
}

export interface OcrPage {
  /** Pixels of the rendered page. */
  width: number
  height: number
  /** Share of dark pixels. */
  ink: number
  lines: OcrLine[]
}

/** A straightened line; the unit is the page height, y grows downwards. */
export interface PlacedLine {
  text: string
  x0: number
  x1: number
  y0: number
  y1: number
  /** Half of a double page. */
  half: 0 | 1
}

type Box = Omit<PlacedLine, 'half'>

type Point = [x: number, y: number]

/** A line in pixels, y downwards: top left, top right, bottom right, bottom left. */
interface PixelLine {
  text: string
  corners: [Point, Point, Point, Point]
}

/** Lines wider than this share of the page give the angle of the page. */
const ANGLE_MIN_WIDTH = 0.1
/** A word gap of this many line heights may be a gap between columns. */
const SPLIT_GAP = 1.2
/** Width / height from which a page may be a double page. */
const DOUBLE_PAGE_ASPECT = 1.15
/** Where the fold of a double page is looked for, as distance from the centre. */
const FOLD_RANGE = 0.08
const FOLD_STEPS = 80
const FOLD_MAX_CROSSING = 0.05
const FOLD_MIN_LINES = 3
/** Distance, in line heights, that sets a running head, foot or table apart. */
const EDGE_DISTANCE = 0.8
const EDGE_MIN_ROWS = 4
const COLUMN_MIN_LINES = 4
const COLUMN_MAX_DEPTH = 12
/** Where a column gap is looked for, as share of the text width. */
const GUTTER_FROM = 0.08
const GUTTER_TO = 0.92
const GUTTER_STEPS = 200
const GUTTER_TOLERANCE = 0.25
const GUTTER_MIN_SIDE = 2
const GUTTER_MIN_OVERLAP = 0.3
const CROSSING_PENALTY = 2
/** A line narrower than this share of the text width may be a table cell. */
const CELL_WIDTH = 0.25
const TABLE_MIN_CELLS = 3
const TABLE_MIN_ROWS = 2
/** A cell this many line heights from every column edge is not on that column. */
const EDGE_TOLERANCE = 2
/** A side of this median text length holds list or page numbers, no column. */
const LABEL_LENGTH = 5
/** Above this number of lines only rows are built. */
const MAX_LAYOUT_LINES = 3_000

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

const height = (line: Box): number => line.y1 - line.y0
const centre = (line: Box): number => (line.y0 + line.y1) / 2
const medianHeight = (lines: readonly Box[]): number => median(lines.map(height))

function minOf(lines: readonly Box[], value: (line: Box) => number): number {
  return lines.reduce((least, line) => Math.min(least, value(line)), Infinity)
}

function maxOf(lines: readonly Box[], value: (line: Box) => number): number {
  return lines.reduce((most, line) => Math.max(most, value(line)), -Infinity)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Total order, so that the result does not depend on the order of the input. */
function compareBoxes(a: Box, b: Box): number {
  return (
    centre(a) - centre(b) ||
    a.x0 - b.x0 ||
    a.x1 - b.x1 ||
    a.y0 - b.y0 ||
    compareText(a.text, b.text)
  )
}

/** Lines whose centres nearly agree, from top to bottom, each left to right. */
function rows<T extends Box>(lines: readonly T[]): T[][] {
  const result: T[][] = []
  for (const line of [...lines].sort(compareBoxes)) {
    const row = result[result.length - 1]
    const first = row?.[0]
    if (first && centre(line) - centre(first) < 0.5 * Math.min(height(line), height(first))) {
      row.push(line)
    } else {
      result.push([line])
    }
  }
  return result.map((row) => row.sort((a, b) => a.x0 - b.x0 || compareBoxes(a, b)))
}

function toPixels(line: OcrLine, width: number, pageHeight: number): PixelLine {
  const point = (i: number): Point => [
    line.quad[2 * i] * width,
    (1 - line.quad[2 * i + 1]) * pageHeight
  ]
  return { text: line.text, corners: [point(0), point(1), point(2), point(3)] }
}

const between = (from: Point, to: Point, t: number): Point => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t
]

/**
 * The recogniser may join neighbouring lines across a narrow column gap. Such a
 * line is cut at every wide word gap; pieces of one column end up in one row
 * again, so a wrong cut does no harm.
 */
function splitAtGaps(
  line: PixelLine,
  words: [number, number][],
  width: number,
  minGap: number
): PixelLine[] {
  const texts = line.text.split(' ').filter((word) => word !== '')
  if (words.length < 2 || words.length !== texts.length) return [line]

  const starts = [0]
  for (let i = 1; i < words.length; i++) {
    if ((words[i][0] - words[i - 1][1]) * width >= minGap) starts.push(i)
  }
  if (starts.length === 1) return [line]

  const [topLeft, topRight, bottomRight, bottomLeft] = line.corners
  const left = Math.min(topLeft[0], bottomLeft[0])
  const span = Math.max(topRight[0], bottomRight[0]) - left
  if (span <= 0) return [line]
  const share = (x: number): number => Math.min(1, Math.max(0, (x * width - left) / span))

  return starts.map((start, i) => {
    const end = starts[i + 1] ?? words.length
    const from = i === 0 ? 0 : share(words[start][0])
    const to = end === words.length ? 1 : share(words[end - 1][1])
    return {
      text: texts.slice(start, end).join(' '),
      corners: [
        between(topLeft, topRight, from),
        between(topLeft, topRight, to),
        between(bottomLeft, bottomRight, to),
        between(bottomLeft, bottomRight, from)
      ]
    }
  })
}

/** Straightened boxes of all lines, joined lines split. */
function placeLines(page: OcrPage): Box[] {
  const { width, height: pageHeight } = page
  const pixelLines = page.lines.map((line) => toPixels(line, width, pageHeight))
  const angle = median(
    pixelLines
      .filter(({ corners }) => corners[1][0] - corners[0][0] > ANGLE_MIN_WIDTH * width)
      .map(({ corners }) =>
        Math.atan2(corners[1][1] - corners[0][1], corners[1][0] - corners[0][0])
      )
  )
  const minGap =
    SPLIT_GAP *
    median(
      pixelLines.map(({ corners }) =>
        Math.hypot(corners[0][0] - corners[3][0], corners[0][1] - corners[3][1])
      )
    )

  const cos = Math.cos(-angle)
  const sin = Math.sin(-angle)
  const turn = ([x, y]: Point): Point => [
    width / 2 + (x - width / 2) * cos - (y - pageHeight / 2) * sin,
    pageHeight / 2 + (x - width / 2) * sin + (y - pageHeight / 2) * cos
  ]

  return pixelLines
    .flatMap((line, i) => splitAtGaps(line, page.lines[i].words, width, minGap))
    .map(({ text, corners }) => {
      const [topLeft, topRight, bottomRight, bottomLeft] = corners.map(turn)
      return {
        text,
        x0: (topLeft[0] + bottomLeft[0]) / 2 / pageHeight,
        x1: (topRight[0] + bottomRight[0]) / 2 / pageHeight,
        y0: (topLeft[1] + topRight[1]) / 2 / pageHeight,
        y1: (bottomLeft[1] + bottomRight[1]) / 2 / pageHeight
      }
    })
}

/** The two pages of a double page, left first; otherwise the page itself. */
function halves(lines: Box[], aspect: number): Box[][] {
  if (aspect < DOUBLE_PAGE_ASPECT) return [lines]
  const tolerance = GUTTER_TOLERANCE * medianHeight(lines)
  let fold = { x: 0, crossing: Infinity, off: Infinity }
  for (let i = -FOLD_STEPS / 2; i <= FOLD_STEPS / 2; i++) {
    const x = aspect * (0.5 + (FOLD_RANGE * i) / (FOLD_STEPS / 2))
    const crossing = lines.filter((l) => l.x0 < x - tolerance && l.x1 > x + tolerance).length
    const off = Math.abs(i)
    if (crossing < fold.crossing || (crossing === fold.crossing && off < fold.off)) {
      fold = { x, crossing, off }
    }
  }
  const left = lines.filter((l) => (l.x0 + l.x1) / 2 < fold.x)
  const right = lines.filter((l) => (l.x0 + l.x1) / 2 >= fold.x)
  if (
    fold.crossing > FOLD_MAX_CROSSING * lines.length ||
    left.length < FOLD_MIN_LINES ||
    right.length < FOLD_MIN_LINES
  ) {
    return [lines]
  }
  return [left, right]
}

/** Takes running head and foot out, so that no column cut moves them into the text. */
function peel(lines: Box[]): { head: Box[]; body: Box[]; foot: Box[] } {
  const all = rows(lines)
  if (all.length < EDGE_MIN_ROWS) return { head: [], body: lines, foot: [] }
  const apart = EDGE_DISTANCE * medianHeight(lines)
  const distance = (upper: Box[], lower: Box[]): number =>
    minOf(lower, (l) => l.y0) - maxOf(upper, (l) => l.y1)
  const start = distance(all[0], all[1]) > apart ? 1 : 0
  const end =
    distance(all[all.length - 2], all[all.length - 1]) > apart ? all.length - 1 : all.length
  return {
    head: all.slice(0, start).flat(),
    body: all.slice(start, end).flat(),
    foot: all.slice(end).flat()
  }
}

interface Gutter {
  left: Box[]
  right: Box[]
  crossing: Box[]
  gap: number
  score: number
}

/**
 * Whether `a` is the better place for a column cut than `b`. A line that is alone
 * in its row costs no score, so without counting the crossing lines the widest
 * gap would be found by declaring the longest lines of a column to cross it.
 */
function isBetter(a: Gutter, b: Gutter): boolean {
  const clean = a.crossing.length === 0
  if (clean !== (b.crossing.length === 0)) return clean
  if (clean) return a.gap > b.gap
  if (a.score !== b.score) return a.score > b.score
  if (a.crossing.length !== b.crossing.length) return a.crossing.length < b.crossing.length
  return a.gap > b.gap
}

function findGutter(lines: Box[]): Gutter | null {
  const from = minOf(lines, (l) => l.x0)
  const width = maxOf(lines, (l) => l.x1) - from
  if (width <= 0) return null
  const tolerance = GUTTER_TOLERANCE * medianHeight(lines)
  const alone = new Set(
    rows(lines)
      .filter((row) => row.length === 1)
      .flat()
  )

  let best: Gutter | null = null
  for (let i = 0; i <= GUTTER_STEPS; i++) {
    const x = from + width * (GUTTER_FROM + ((GUTTER_TO - GUTTER_FROM) * i) / GUTTER_STEPS)
    const left: Box[] = []
    const right: Box[] = []
    const crossing: Box[] = []
    for (const line of lines) {
      if (line.x1 <= x + tolerance) left.push(line)
      else if (line.x0 >= x - tolerance) right.push(line)
      else crossing.push(line)
    }
    if (left.length < GUTTER_MIN_SIDE || right.length < GUTTER_MIN_SIDE) continue

    const leftTop = minOf(left, (l) => l.y0)
    const leftBottom = maxOf(left, (l) => l.y1)
    const rightTop = minOf(right, (l) => l.y0)
    const rightBottom = maxOf(right, (l) => l.y1)
    const overlap = Math.min(leftBottom, rightBottom) - Math.max(leftTop, rightTop)
    const shorter = Math.min(leftBottom - leftTop, rightBottom - rightTop)
    if (overlap < GUTTER_MIN_OVERLAP * shorter) continue

    const candidate: Gutter = {
      left,
      right,
      crossing,
      gap: minOf(right, (l) => l.x0) - maxOf(left, (l) => l.x1),
      score:
        Math.min(left.length, right.length) -
        CROSSING_PENALTY * crossing.filter((line) => !alone.has(line)).length
    }
    if (!best || isBetter(candidate, best)) best = candidate
  }
  return best
}

const textLength = (lines: Box[]): number => median(lines.map((l) => l.text.length))

/**
 * Tables: runs of rows of narrow lines side by side, at least two of them with
 * three or more. A row of three or more may hold one wide cell, such as a long
 * label. No cell need cross the column gap, so the column cut alone would hand
 * the columns of a table to the columns of the text.
 *
 * Short lines of several columns look the same. A table is told apart from them
 * by the text around it: the lines outside all such rows show where columns
 * start, and cells of a table start elsewhere too. Without such text nothing is
 * a table.
 */
function findTables(lines: Box[]): Box[][][] {
  const narrow = CELL_WIDTH * (maxOf(lines, (l) => l.x1) - minOf(lines, (l) => l.x0))
  const isWide = (line: Box): boolean => line.x1 - line.x0 >= narrow
  const runs: Box[][][] = []
  const text: Box[] = []
  let run: Box[][] = []
  const endRun = (): void => {
    // Single lines at either end are the text around the table.
    const first = run.findIndex((row) => row.length > 1)
    const last = run.reduce((found, row, i) => (row.length > 1 ? i : found), -1)
    if (first >= 0) runs.push(run.slice(first, last + 1))
    run = []
  }
  for (const row of rows(lines)) {
    const wide = row.filter(isWide).length
    if (wide === 0 || (wide === 1 && row.length >= TABLE_MIN_CELLS)) {
      run.push(row)
    } else {
      text.push(...row)
      endRun()
    }
  }
  endRun()

  const tolerance = EDGE_TOLERANCE * medianHeight(lines)
  const startsNear = (line: Box, x0: number): boolean => Math.abs(line.x0 - x0) <= tolerance
  const isEdge = (x0: number): boolean =>
    text.filter((line) => startsNear(line, x0)).length >= COLUMN_MIN_LINES
  if (!text.some((line) => isEdge(line.x0))) return []
  return runs.filter(
    (table) =>
      table.filter((row) => row.length >= TABLE_MIN_CELLS && row.some((line) => !isEdge(line.x0)))
        .length >= TABLE_MIN_ROWS
  )
}

/**
 * The cells of the tables that reach across the column gap. A table within one
 * column stays with its column. Without columns every table counts.
 */
function spanningCells(lines: Box[]): Set<Box> {
  const tables = findTables(lines)
  const cells = new Set(tables.flat(2))
  if (cells.size === 0) return cells
  const gutter = findGutter(lines.filter((line) => !cells.has(line)))
  if (!gutter) return cells
  const x = (maxOf(gutter.left, (l) => l.x1) + minOf(gutter.right, (l) => l.x0)) / 2
  const spans = (row: Box[]): boolean => row.some((l) => l.x0 < x) && row.some((l) => l.x1 > x)
  return new Set(tables.filter((table) => table.filter(spans).length >= TABLE_MIN_ROWS).flat(2))
}

/** Reading order of a block of text: columns first, rows where there are none. */
function columns(lines: Box[], depth: number): Box[] {
  const flat = (): Box[] => rows(lines).flat()
  if (lines.length < COLUMN_MIN_LINES || depth > COLUMN_MAX_DEPTH) return flat()
  const table = spanningCells(lines)
  const gutter = findGutter(lines.filter((line) => !table.has(line)))
  if (!gutter) return flat()

  if (gutter.crossing.length === 0) {
    if (textLength(gutter.left) <= LABEL_LENGTH || textLength(gutter.right) <= LABEL_LENGTH) {
      return flat()
    }
    if (table.size === 0) {
      return [...columns(gutter.left, depth + 1), ...columns(gutter.right, depth + 1)]
    }
  } else if (gutter.score <= 0) {
    return flat()
  }

  // Rows with a crossing line or a table cell cut the area into bands from top to bottom.
  const crossing = new Set([...gutter.crossing, ...table])
  const apart = EDGE_DISTANCE * medianHeight(lines)
  const result: Box[] = []
  let band: Box[] = []
  let block: Box[] = []
  // A table or figure across the columns that splits a word waits until the
  // text below it has been read. Unlike running text, it stands apart from the
  // text above it.
  const endBand = (): void => {
    if (band.length === 0) return
    const text = columns(band, depth + 1)
    const before = result[result.length - 1]
    const interrupts =
      before &&
      block.length > 0 &&
      breaksWord(before.text, text[0].text) &&
      minOf(block, (l) => l.y0) - maxOf(result, (l) => l.y1) > apart
    if (interrupts) {
      result.push(...text, ...block)
    } else {
      result.push(...block, ...text)
    }
    block = []
    band = []
  }
  for (const row of rows(lines)) {
    if (row.some((line) => crossing.has(line))) {
      endBand()
      block.push(...row)
    } else {
      band.push(...row)
    }
  }
  endBand()
  return [...result, ...block]
}

/** Every input line appears; split lines appear as their pieces. */
export function orderPage(page: OcrPage): PlacedLine[] {
  const lines = placeLines(page)
  if (lines.length > MAX_LAYOUT_LINES) {
    return rows(lines)
      .flat()
      .map((line) => ({ ...line, half: 0 }))
  }
  return halves(lines, page.width / page.height).flatMap((part, i) => {
    const { head, body, foot } = peel(part)
    const half = i === 0 ? 0 : 1
    return [...head, ...columns(body, 0), ...foot].map((line): PlacedLine => ({ ...line, half }))
  })
}
