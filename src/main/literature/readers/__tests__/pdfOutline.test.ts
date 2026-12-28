// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { makePdf, type PdfBookmark } from '../../__tests__/pdfFixtures'
import type { LiteratureTocEntry } from '../../../../shared/types/Literature'
import { readPdfOutline } from '../pdfOutline'
import { pdfReader } from '../pdfReader'

const signal = (): AbortSignal => new AbortController().signal

let dir: string
let count = 0

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pdf-outline-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

afterEach(() => vi.useRealTimers())

async function tocOf(outline?: PdfBookmark[], pages = 4): Promise<LiteratureTocEntry[]> {
  const path = join(dir, `${++count}.pdf`)
  const content = Array.from({ length: pages }, (_, i) => [{ text: `Seite ${i}`, y: 500 }])
  writeFileSync(path, makePdf(content, { outline }))
  const file = await pdfReader.open(path, signal())
  try {
    return await file.readToc(signal())
  } finally {
    file.close()
  }
}

const entry = (level: number, title: string, part: number): LiteratureTocEntry => ({
  level,
  title,
  part,
  para: 0
})

describe('readPdfOutline (#303)', () => {
  it('reads levels, umlauts and named targets in reading order', async () => {
    expect(
      await tocOf([
        {
          title: 'Einführung für Ärztinnen',
          page: 0,
          items: [
            { title: '  Über\ndie Übertragung ', page: 1, named: 'kap.1' },
            { title: 'Zweitens', page: 2 }
          ]
        },
        { title: 'Schluss', page: 3, named: 'ende' }
      ])
    ).toEqual([
      entry(1, 'Einführung für Ärztinnen', 0),
      entry(2, 'Über die Übertragung', 1),
      entry(2, 'Zweitens', 2),
      entry(1, 'Schluss', 3)
    ])
  })

  it('gives a heading without target the one of its first child that has one', async () => {
    expect(
      await tocOf([
        {
          title: 'Teil',
          items: [
            { title: 'Zwischentitel', items: [{ title: 'A', page: 2 }] },
            { title: 'B', page: 3 }
          ]
        }
      ])
    ).toEqual([
      entry(1, 'Teil', 2),
      entry(2, 'Zwischentitel', 2),
      entry(3, 'A', 2),
      entry(2, 'B', 3)
    ])
  })

  it('drops entries without title or usable target and keeps their children', async () => {
    expect(
      await tocOf([
        { title: 'Gut', page: 0 },
        { title: '', page: 1, items: [{ title: 'Kind', page: 1 }] },
        { title: 'Ohne Ziel' },
        { title: 'Unbekannter Name', raw: '/Dest (nirgends)' },
        { title: 'Zu weit', raw: '/Dest [99 /Fit]' },
        { title: 'Negativ', raw: '/Dest [-1 /Fit]' },
        { title: 'Keine Seite', raw: '/Dest [1 0 R /Fit]' },
        { title: 'Fremd', raw: '/A << /S /URI /URI (https://example.org) >>' },
        { title: 'Andere Datei', raw: '/A << /S /GoToR /F (b.pdf) /D [0 /Fit] >>' },
        { title: 'Zahl', raw: '/Dest [3 /Fit]' },
        { title: 'Aktion', raw: '/A << /S /GoTo /D [2 /Fit] >>' }
      ])
    ).toEqual([entry(1, 'Gut', 0), entry(1, 'Kind', 1), entry(1, 'Zahl', 3), entry(1, 'Aktion', 2)])
  })

  it('moves what stood below dropped entries up, one level per dropped ancestor', async () => {
    expect(
      await tocOf([
        { title: 'Eins', page: 0 },
        {
          title: '',
          page: 1,
          items: [
            { title: '', items: [{ title: 'Tief', page: 2, items: [{ title: 'Kind', page: 3 }] }] },
            { title: 'Daneben', page: 3 }
          ]
        }
      ])
    ).toEqual([
      entry(1, 'Eins', 0),
      entry(1, 'Tief', 2),
      entry(2, 'Kind', 3),
      entry(1, 'Daneben', 3)
    ])
  })

  it('takes a page beyond the document for no target, as of a wrong page count', async () => {
    const ref = (num: number): unknown[] => [{ num, gen: 0 }, { name: 'Fit' }]
    const doc = {
      numPages: 3,
      getOutline: async () =>
        [1, 2, 3, 4].map((num) => ({ title: `K${num}`, dest: ref(num), items: [] })),
      getPageIndex: async ({ num }: { num: number }) => [0, 3, -1, 2][num - 1]
    } as unknown as PDFDocumentProxy
    expect(await readPdfOutline(doc, signal())).toEqual([entry(1, 'K1', 0), entry(1, 'K4', 2)])
  })

  it('limits the level to 9', async () => {
    let item: PdfBookmark = { title: 'tief', page: 1 }
    for (let i = 0; i < 12; i++) item = { title: `e${i}`, page: 0, items: [item] }
    const levels = (await tocOf([item])).map((e) => e.level)
    expect(levels).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 9, 9])
  })

  it('stops at 5000 entries', async () => {
    const outline = Array.from({ length: 5100 }, (_, i) => ({ title: `K${i}`, page: i % 4 }))
    expect(await tocOf(outline)).toHaveLength(5000)
  })

  it.each([
    ['no bookmarks', undefined],
    ['a single one', [{ title: 'A', page: 0 }]],
    [
      'all at the same place',
      [
        { title: 'A', page: 0 },
        { title: 'B', page: 0 }
      ]
    ]
  ])('is empty with %s', async (_name, outline) => {
    expect(await tocOf(outline)).toEqual([])
  })

  it('tells two places on the same page apart', async () => {
    const toc = await tocOf([
      { title: 'A', page: 0, y: 800 },
      { title: 'B', page: 0, y: 300 }
    ])
    expect(toc).toEqual([entry(1, 'A', 0), entry(1, 'B', 0)])
  })

  it('ends on a cycle of bookmarks', async () => {
    const path = join(dir, `${++count}.pdf`)
    const pdf = makePdf([[], []], {
      outline: [
        { title: 'A', page: 0 },
        { title: 'B', page: 1 }
      ]
    }).toString('latin1')
    // B points back to A as its next and as its child; same length, offsets hold
    const first = /\/First (\d+) 0 R/.exec(pdf)![1]
    const cyclic = pdf.replace(/\/Prev \d+ 0 R/, `/Next ${first} 0 R`)
    writeFileSync(path, Buffer.from(cyclic, 'latin1'))
    const file = await pdfReader.open(path, signal())
    expect(await file.readToc(signal())).toEqual([entry(1, 'A', 0), entry(1, 'B', 1)])
    file.close()
  })

  it('stops when aborted', async () => {
    const path = join(dir, `${++count}.pdf`)
    writeFileSync(path, makePdf([[]], { outline: [{ title: 'A', page: 0 }] }))
    const file = await pdfReader.open(path, signal())
    await expect(file.readToc(AbortSignal.abort())).rejects.toThrow('abgebrochen')
    file.close()
  })

  it('does not wait forever for pdfjs', async () => {
    vi.useFakeTimers()
    const doc = { getOutline: () => new Promise(() => {}) } as unknown as PDFDocumentProxy
    const failed = expect(readPdfOutline(doc, signal())).rejects.toThrow('timeout')
    await vi.advanceTimersByTimeAsync(30_000)
    await failed
  })
})
