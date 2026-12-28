// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { LiteratureTocEntry } from '../../../shared/types/Literature'
import { buildReadingText, type ReadingPart } from '../../../shared/utils/literatureReading'
import { countWords } from '../../../shared/utils/literatureText'
import {
  buildChapters,
  chapterPath,
  chaptersAt,
  chaptersIn,
  chapterWords,
  type WorkChapter
} from '../workChapters'

const part = (ord: number, text: string): ReadingPart => ({ ord, text, missing: text === '' })
const entry = (level: number, title: string, at: number, para = 0): LiteratureTocEntry => ({
  level,
  title,
  part: at,
  para
})

function build(
  toc: LiteratureTocEntry[],
  texts: string[]
): { text: string; chapters: WorkChapter[]; of: (title: string) => string } {
  const parts = texts.map((text, ord) => part(ord, text))
  const reading = buildReadingText(parts, 'epub')
  const chapters = buildChapters(toc, parts, reading)
  return {
    text: reading.text,
    chapters,
    of: (title) => {
      const found = chapters.find((c) => c.title === title)!
      return reading.text.slice(found.start, found.end).trimEnd()
    }
  }
}

const titlesAt = (chapters: WorkChapter[], position: number): string[] =>
  chaptersAt(chapters, position).map((c) => c.title)

describe('Kapitel eines Werks (#302)', () => {
  it('ein Kapitel schliesst seine Unterkapitel ein und endet vor dem nächsten', () => {
    const { chapters, of, text } = build(
      [entry(1, 'A', 0), entry(2, 'A1', 0, 1), entry(2, 'A2', 1), entry(1, 'B', 2)],
      ['eins\nzwei drei', 'vier', 'fünf']
    )
    expect(of('A')).toBe('eins\nzwei drei\nvier')
    expect(of('A1')).toBe('zwei drei')
    expect(of('A2')).toBe('vier')
    expect(of('B')).toBe('fünf')
    expect(chapters.map((c) => c.parent)).toEqual([null, 0, 0, null])
    expect(chapterWords(text, chapters)).toEqual([4, 2, 1, 1])
    expect(titlesAt(chapters, 0)).toEqual(['A'])
    expect(titlesAt(chapters, text.indexOf('zwei'))).toEqual(['A1'])
    expect(titlesAt(chapters, text.length)).toEqual([])
    expect(chaptersIn(chapters, 0, text.indexOf('fünf') + 1).map((c) => c.title)).toEqual([
      'A',
      'A1',
      'A2',
      'B'
    ])
    expect(chapterPath(chapters, chapters[2])).toEqual(['A', 'A2'])
  })

  it('zwei Überschriften am selben Ort erhalten denselben Bereich', () => {
    const { chapters, of } = build(
      [entry(1, 'A', 0), entry(1, 'Auch A', 0), entry(1, 'B', 1)],
      ['eins', 'zwei']
    )
    expect(of('A')).toBe('eins')
    expect(of('Auch A')).toBe('eins')
    expect(titlesAt(chapters, 0)).toEqual(['A', 'Auch A'])
  })

  it('Teile ohne Text: leer, nie der Text des nächsten Kapitels', () => {
    const { of } = build(
      [entry(1, 'Bild', 0), entry(1, 'B', 1), entry(1, 'Titelbild', 2), entry(1, 'Ende', 5)],
      ['', 'zwei', '', 'drei', 'vier', '']
    )
    expect(of('Bild')).toBe('')
    // Das Kapitel beginnt mit einem Bild, sein Text folgt
    expect(of('Titelbild')).toBe('drei\nvier')
    expect(of('Ende')).toBe('')
  })

  it('unsortiertes Verzeichnis und Ebenensprünge', () => {
    const { chapters, of } = build(
      [entry(2, 'Spät', 2), entry(1, 'Früh', 0), entry(4, 'Tief', 1), entry(2, 'Mitte', 1)],
      ['eins', 'zwei', 'drei']
    )
    expect(of('Spät')).toBe('drei')
    expect(of('Früh')).toBe('eins\nzwei\ndrei')
    expect(of('Tief')).toBe('zwei\ndrei')
    expect(of('Mitte')).toBe('zwei\ndrei')
    expect(chapters.map((c) => c.parent)).toEqual([null, null, 1, 1])
    expect(chapters.every((c) => c.end >= c.start)).toBe(true)
  })

  it('Absatz ausserhalb des Teils wird auf den letzten begrenzt', () => {
    const { of } = build([entry(1, 'A', 0, 99)], ['eins\nzwei'])
    expect(of('A')).toBe('zwei')
  })

  it('über eine getrennte Silbe am Seitenende', () => {
    const parts = [part(0, 'Ein Bei-'), part(1, 'spiel hier')]
    const reading = buildReadingText(parts, 'pdf')
    const [a, b] = buildChapters([entry(1, 'A', 0), entry(1, 'B', 1)], parts, reading)
    expect(reading.text.slice(a.start, a.end) + reading.text.slice(b.start, b.end)).toBe(
      reading.text
    )
  })

  it('250000 Wörter und 5000 Einträge', () => {
    const texts = Array.from({ length: 500 }, () =>
      Array.from({ length: 10 }, () => 'Wort '.repeat(50).trim()).join('\n')
    )
    const toc = Array.from({ length: 5000 }, (_, i) =>
      entry((i % 3) + 1, `K${i}`, Math.floor(i / 10), i % 10)
    )
    const parts = texts.map((text, ord) => part(ord, text))
    const reading = buildReadingText(parts, 'pdf')
    const started = performance.now()
    const chapters = buildChapters(toc, parts, reading)
    const words = chapterWords(reading.text, chapters)
    for (let i = 0; i < 15; i++) chaptersAt(chapters, i * 50_000)
    const elapsed = performance.now() - started
    console.info(`Kapitel samt Umfang: ${elapsed.toFixed(0)} ms`)
    expect(countWords(reading.text)).toBe(250_000)
    expect(words).toHaveLength(5000)
    expect(elapsed).toBeLessThan(2000)
  })
})
