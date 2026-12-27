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

/** What Vision reports for a page scanned askew: the same lines with tilted corners. */
function askew(page: OcrPage, degrees: number): OcrPage {
  const { width, height } = page
  const cos = Math.cos((degrees * Math.PI) / 180)
  const sin = Math.sin((degrees * Math.PI) / 180)
  const turn = (x: number, y: number): [number, number] => {
    const [dx, dy] = [x * width - width / 2, (1 - y) * height - height / 2]
    return [
      (width / 2 + dx * cos - dy * sin) / width,
      1 - (height / 2 + dx * sin + dy * cos) / height
    ]
  }
  const lines = page.lines.map((l) => ({
    ...l,
    quad: [0, 1, 2, 3].flatMap((i) => turn(l.quad[2 * i], l.quad[2 * i + 1]))
  }))
  return { ...page, lines }
}

const ANGLES = [-3, -2, -1, 1, 2, 3]

/**
 * Vision output of four scanned pages: two columns straight, askew by 1 and by
 * 3 degrees, and with a table across both. The lines stand in reading order;
 * the placeholder text keeps length, line-end hyphen and lowercase start.
 */
const VISION_PAGES = JSON.parse(
  readFileSync(join(process.cwd(), 'tests/fixtures/ocr-layout/vision-pages.json'), 'utf-8')
) as (OcrPage & { name: string })[]

describe('orderPage', () => {
  it('has the four pages read by Vision', () => {
    expect(VISION_PAGES.map((page) => page.name)).toEqual([
      'gerade',
      'schief1',
      'schief3',
      'tabelle'
    ])
  })

  it.each(VISION_PAGES.map((page) => [page.name, page] as const))(
    'reads the Vision page %s in exact order',
    (_name, page) => {
      expect(order(shuffled(page.lines, random(7)), page)).toEqual(texts(page.lines))
    }
  )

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

  it.each(ANGLES)('reads two columns under a title on a page askew by %s degrees', (degrees) => {
    const title = line('A title across both columns of the page', 200, 200, 1800)
    const left = column('left', 42, 150, 400, 980)
    const right = column('right', 42, 1020, 400, 1850)
    // Ragged lines at the end of a paragraph, as in running text.
    for (const i of [6, 17, 25]) {
      left[i] = line(left[i].text, 150, 400 + 60 * i, 500)
      right[i] = line(right[i].text, 1020, 400 + 60 * i, 1500)
    }
    const page = askew({ ...PAGE, ink: 0.2, lines: [title, ...left, ...right] }, degrees)
    expect(order(shuffled(page.lines, random(5)))).toEqual(texts([title, ...left, ...right]))
  })

  it.each(FIXTURES.flatMap((page) => ANGLES.map((angle) => [page.name, angle, page] as const)))(
    'reads %s, askew by %s degrees, in consecutive ranks',
    (_name, degrees, page) => {
      const ranks = orderPage(askew(page, degrees))
        .map((placed) => /^r(\d+)/.exec(placed.text))
        .filter((match) => match !== null)
        .map((match) => Number(match![1]))
      const known = page.lines.filter((l) => l.text.startsWith('r')).length
      expect(ranks).toEqual(Array.from({ length: known }, (_, i) => i))
    }
  )

  /** Two columns, a table across both, two columns; `end` closes the part above. */
  function interrupted(end: string, next: string) {
    const above = [column('a', 6, 150, 300, 950), column('b', 6, 1050, 300, 1850)]
    const table = column('table', 3, 150, 700, 1850)
    const below = [column('c', 6, 150, 920, 950), column('d', 6, 1050, 920, 1850)]
    above[1][5] = line(end, 1050, 600, 1850)
    below[0][0] = line(next, 150, 920, 950)
    return { above: above.flat(), table, below: below.flat() }
  }

  it('moves a table that interrupts a hyphenated word behind the text that follows', () => {
    const { above, table, below } = interrupted('und viele Erwachse-', 'nen berichten davon')
    expect(order([...above, ...table, ...below])).toEqual(texts([...above, ...below, ...table]))
  })

  it.each([
    ['the sentence ends before it', 'und viele Erwachsene.', 'nen berichten davon'],
    ['a capital follows it', 'und viele Erwachse-', 'Nun berichten sie'],
    ['the hyphen is suspended', 'die Kinder-', 'und Jugendlichen']
  ])('leaves a table in place when %s', (_case, end, next) => {
    const { above, table, below } = interrupted(end, next)
    expect(order([...above, ...table, ...below])).toEqual(texts([...above, ...table, ...below]))
  })

  it('leaves two loosely set lines of one column in place when the text goes on', () => {
    const loose = (start: string, end: string, y: number): OcrLine => ({
      ...line(`${start} ${end}`, 150, y, 1850),
      words: [
        [150 / 2000, 900 / 2000],
        [1000 / 2000, 1850 / 2000]
      ]
    })
    const full = ['nen berichten davon', 'full two', 'full three'].map((text, i) =>
      line(text, 150, 360 + 60 * i, 1850)
    )
    const lines = [loose('viele', 'Erwachse-', 300), ...full, loose('konnten', 'gehen', 540)]
    expect(order(lines)).toEqual(['viele', 'Erwachse-', ...texts(full), 'konnten', 'gehen'])
  })

  it('reads a table whose cells stay within the columns in one piece', () => {
    const above = [column('a', 6, 150, 300, 950), column('b', 6, 1050, 300, 1850)]
    const table = Array.from({ length: 3 }, (_, i) =>
      [150, 700, 1100, 1600].map((x) => line(`c${i} ${x}`, x, 700 + 60 * i, x + 200))
    ).flat()
    const below = [column('d', 6, 150, 920, 950), column('e', 6, 1050, 920, 1850)]
    const lines = [...above.flat(), ...table, ...below.flat()]
    expect(order(shuffled(lines, random(9)))).toEqual(texts(lines))
  })

  /** Columns of short entries side by side, as in an index, given column by column. */
  function index(starts: number[], count: number, width: number): OcrLine[][] {
    return starts.map((x, c) => column(`k${c}`, count, x, 300, x + width))
  }

  it.each([
    ['a three-column index', [150, 750, 1350], 300],
    ['a four-column page', [150, 600, 1050, 1500], 400]
  ])('reads %s column by column', (_case, starts, width) => {
    const title = line('A heading across all of the columns', 150, 150, 1700)
    const lines = [title, ...index(starts, 20, width).flat()]
    expect(order(shuffled(lines, random(11)))).toEqual(texts(lines))
  })

  it('takes short rows of three columns of running text for no table', () => {
    const columnsOfText = [150, 750, 1350].map((x, c) =>
      column(`k${c}`, 12, x, 300, x + 550).map((l, i) =>
        i === 5 || i === 6 ? line(l.text, x, 300 + 60 * i, x + 200) : l
      )
    )
    const lines = columnsOfText.flat()
    expect(order(shuffled(lines, random(11)))).toEqual(texts(lines))
  })

  /** A table of four rows and three cells within the left column, from y = 900. */
  const tableInColumn = Array.from({ length: 4 }, (_, i) =>
    [150, 450, 750].map((x) => line(`t${i} ${x}`, x, 900 + 60 * i, x + 150))
  ).flat()

  it.each([
    ['beside an empty area', [...column('r', 10, 1050, 300, 1850)], 1140],
    ['below the end of the right column', [], 0]
  ])('keeps a table within one column there %s', (_case, rightTop, rightBelow) => {
    const left = [
      ...column('a', 10, 150, 300, 950),
      ...tableInColumn,
      ...column('b', 10, 150, 1140, 950)
    ]
    const right = rightTop.length
      ? [...rightTop, ...column('s', 10, 1050, rightBelow, 1850)]
      : column('r', 10, 1050, 300, 1850)
    const lines = [...left, ...right]
    expect(order(shuffled(lines, random(13)))).toEqual(texts(lines))
  })

  it('keeps a table across both columns together when one label is long', () => {
    const above = [column('a', 6, 150, 300, 950), column('b', 6, 1050, 300, 1850)]
    const table = Array.from({ length: 4 }, (_, i) => [
      line(`label ${i}`, 150, 700 + 60 * i, i === 2 ? 700 : 350),
      line(`n${i}`, 1100, 700 + 60 * i, 1150),
      line(`value ${i}`, 1600, 700 + 60 * i, 1750)
    ]).flat()
    const below = [column('c', 6, 150, 980, 950), column('d', 6, 1050, 980, 1850)]
    const lines = [...above.flat(), ...table, ...below.flat()]
    expect(order(shuffled(lines, random(9)))).toEqual(texts(lines))
  })

  it('keeps a table between full-width text row by row', () => {
    const above = column('a', 6, 150, 300, 1850)
    const table = Array.from({ length: 3 }, (_, i) =>
      [150, 700, 1200, 1600].map((x) => line(`c${i} ${x}`, x, 700 + 60 * i, x + 200))
    ).flat()
    const lines = [...above, ...table, ...column('b', 6, 150, 920, 1850)]
    expect(order(shuffled(lines, random(9)))).toEqual(texts(lines))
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
