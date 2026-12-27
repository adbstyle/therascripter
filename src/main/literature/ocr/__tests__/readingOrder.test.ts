// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { orderPage, type OcrLine, type OcrPage } from '../readingOrder'

/** Geometry of real pages; the text is the expected rank, `u` = no known rank. */
const FIXTURES = JSON.parse(
  readFileSync(join(process.cwd(), 'tests/fixtures/ocr-layout/pages.json'), 'utf-8')
) as (OcrPage & { name: string })[]

const PAGE = { width: 2000, height: 3000 }

/** A line box in pixels, y downwards. */
function line(text: string, x0: number, y0: number, x1: number, page = PAGE): OcrLine {
  const [left, right] = [x0 / page.width, x1 / page.width]
  const [top, bottom] = [1 - y0 / page.height, 1 - (y0 + 40) / page.height]
  return { text, quad: [left, top, right, top, right, bottom, left, bottom], words: [] }
}

/** Lines one below the other, 60 px apart. */
function column(name: string, count: number, x0: number, y0: number, x1: number, page = PAGE) {
  return Array.from({ length: count }, (_, i) =>
    line(`${name} line ${i + 1}`, x0, y0 + 60 * i, x1, page)
  )
}

const order = (lines: OcrLine[], page = PAGE): string[] =>
  orderPage({ ...page, ink: 0.2, lines }).map((placed) => placed.text)

const texts = (lines: OcrLine[]): string[] => lines.map((l) => l.text)

/** Small deterministic generator. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

function shuffled<T>(items: T[], next: () => number): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

describe('orderPage', () => {
  it('has the seven measured pages', () => {
    expect(FIXTURES).toHaveLength(7)
  })

  it.each(FIXTURES.map((page) => [page.name, page] as const))(
    'reads %s in strictly consecutive ranks',
    (_name, page) => {
      const ranks = orderPage(page)
        .map((placed) => /^r(\d+)/.exec(placed.text))
        .filter((match) => match !== null)
        .map((match) => Number(match![1]))
      const known = page.lines.filter((l) => l.text.startsWith('r')).length
      expect(ranks).toEqual(Array.from({ length: known }, (_, i) => i))
    }
  )

  it('keeps a table of contents with page numbers row by row', () => {
    const lines = Array.from({ length: 6 }, (_, i) => [
      line(`Chapter number ${i + 1}`, 200, 300 + 60 * i, 900),
      line(`${10 + i}`, 1700, 300 + 60 * i, 1750)
    ]).flat()
    expect(order(lines)).toEqual(texts(lines))
  })

  it('keeps the numbers of a list next to their items', () => {
    const lines = Array.from({ length: 5 }, (_, i) => [
      line(`${i + 1}.`, 200, 300 + 60 * i, 240),
      line(`This is the text of item ${i + 1}`, 320, 300 + 60 * i, 1500)
    ]).flat()
    expect(order(lines)).toEqual(texts(lines))
  })

  it('reads margin notes in one piece, not between the lines', () => {
    const body = column('body', 12, 200, 300, 1500)
    const notes = [
      line('margin note one', 1600, 420, 1900),
      line('margin note two', 1600, 480, 1900)
    ]
    expect(order([...body, ...notes])).toEqual(texts([...body, ...notes]))
  })

  it('reads a title across two columns first, then the columns', () => {
    const title = line('A title across both columns of the page', 400, 200, 1600)
    const left = column('left', 8, 150, 400, 950)
    const right = column('right', 8, 1050, 400, 1850)
    const lines = [title, ...left.flatMap((l, i) => [l, right[i]])]
    expect(order(lines)).toEqual(texts([title, ...left, ...right]))
  })

  it('reads a short right column after the whole left one', () => {
    const left = column('left', 12, 150, 300, 950)
    const right = column('right', 3, 1050, 300, 1850)
    expect(order([...right, ...left])).toEqual(texts([...left, ...right]))
  })

  it('reads a double page half by half, with heads and page numbers', () => {
    const page = { width: 4000, height: 3000 }
    const half = (name: string, offset: number, number: string) => [
      line(`${name} running head`, offset + 300, 100, offset + 1200, page),
      ...column(name, 8, offset + 200, 400, offset + 1800, page),
      line(number, offset + 950, 2800, offset + 1050, page)
    ]
    const left = half('left', 0, '12')
    const right = half('right', 2000, '13')
    const result = orderPage({ ...page, ink: 0.2, lines: shuffled([...left, ...right], random(3)) })
    expect(result.map((l) => l.text)).toEqual(texts([...left, ...right]))
    expect(result.map((l) => l.half)).toEqual([...left.map(() => 0), ...right.map(() => 1)])
  })

  it('splits a line joined across the column gap by its words', () => {
    const left = column('left', 6, 150, 300, 950)
    const right = column('right', 6, 1050, 300, 1850)
    const joined: OcrLine = {
      ...line('left end right start', 150, 660, 1850),
      words: [
        [150 / 2000, 500 / 2000],
        [520 / 2000, 950 / 2000],
        [1050 / 2000, 1400 / 2000],
        [1420 / 2000, 1850 / 2000]
      ]
    }
    expect(order([...left, ...right, joined])).toEqual([
      ...texts(left),
      'left end',
      ...texts(right),
      'right start'
    ])
  })

  it('leaves a joined line whole when the word positions do not fit its text', () => {
    const joined: OcrLine = { ...line('a b c', 150, 660, 1850), words: [[0.1, 0.2]] }
    expect(order([joined])).toEqual(['a b c'])
  })

  it('never halves a portrait page', () => {
    const left = column('left', 6, 150, 300, 950)
    const right = column('right', 6, 1050, 300, 1850)
    const result = orderPage({ ...PAGE, ink: 0.2, lines: [...left, ...right] })
    expect(result.every((l) => l.half === 0)).toBe(true)
  })

  it('loses and doubles nothing and ignores the order of the input', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed)
      const page = { width: seed % 2 ? 2000 : 4000, height: 3000 }
      const lines = Array.from({ length: 1 + Math.floor(next() * 120) }, (_, i) => {
        const x0 = next() * page.width * 0.9
        return line(`n${i}`, x0, next() * 2900, x0 + next() * (page.width - x0), page)
      })
      const result = order(lines, page)
      expect([...result].sort()).toEqual(texts(lines).sort())
      expect(order(shuffled(lines, next), page)).toEqual(result)
    }
  })

  it('only builds rows for a page with more than 3000 lines', () => {
    const lines = Array.from({ length: 3001 }, (_, i) => line(`n${i}`, 100, i * 50, 500))
    expect(order(lines)).toEqual(texts(lines))
  })
})
