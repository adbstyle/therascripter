// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { countWords } from '../../../shared/utils/literatureText'
import { PLACE_CHARS, PLACE_WORDS, placeWindow, type PlaceDirection } from '../workWindow'

const words = (n: number, from = 0): string =>
  Array.from({ length: n }, (_, i) => `w${from + i}${i % 17 === 16 ? '\n' : ' '}`)
    .join('')
    .trim()

/** Von `at` aus in beide Richtungen bis zum Rand; die Fenster der Reihe nach. */
function readAll(text: string, at: number): string[] {
  const first = placeWindow(text, at, 'around')
  const windows = [text.slice(first.start, first.end)]
  for (let start = first.start; start > 0; ) {
    const w = placeWindow(text, start, 'before')
    expect(w.end).toBe(start)
    expect(w.start).toBeLessThan(start)
    windows.unshift(text.slice(w.start, w.end))
    start = w.start
  }
  for (let end = first.end; end < text.length; ) {
    const w = placeWindow(text, end, 'after')
    expect(w.start).toBe(end)
    expect(w.end).toBeGreaterThan(end)
    windows.push(text.slice(w.start, w.end))
    end = w.end
  }
  return windows
}

describe('Text rund um eine Stelle (#302)', () => {
  const text = words(5000)
  const count = (at: number, direction: PlaceDirection): [number, number] => {
    const { start, end } = placeWindow(text, at, direction)
    return [countWords(text.slice(start, at)), countWords(text.slice(at, end))]
  }
  const middle = text.indexOf('w2500 ')

  it('400 davor und 600 danach, mit Richtung 1000', () => {
    expect(count(middle, 'around')).toEqual([400, 600])
    expect(count(middle, 'before')).toEqual([PLACE_WORDS, 0])
    expect(count(middle, 'after')).toEqual([0, PLACE_WORDS])
  })

  it('am Anfang und Ende geht der Rest an die andere Seite', () => {
    expect(count(0, 'around')).toEqual([0, 1000])
    expect(count(text.indexOf('w100 '), 'around')).toEqual([100, 900])
    expect(count(text.length, 'around')).toEqual([1000, 0])
    expect(count(text.indexOf('w4900 '), 'around')).toEqual([900, 100])
    expect(placeWindow(text, 0, 'before')).toEqual({ start: 0, end: 0 })
    expect(placeWindow(text, text.length, 'after')).toEqual({
      start: text.length,
      end: text.length
    })
  })

  it('eine Stelle mitten im Wort beginnt am Wortanfang', () => {
    const { start } = placeWindow(text, middle + 2, 'after')
    expect(start).toBe(middle)
  })

  it.each([
    ['Wörter', text],
    ['ohne Leerzeichen', '漢字😀'.repeat(9000)],
    ['ohne Leerzeichen, versetzt', `a${'😀'.repeat(20_000)}`],
    ['lange und kurze Zeichenfolgen', `${words(30)} ${'x'.repeat(30_000)} ${words(2000)}`],
    ['lange Wörter', `${'abcdefghijklmnopqrstuvwxyzabcdefghij '.repeat(1500)}ende`]
  ])('%s: lückenlos, ohne halbe Zeichen, in den Grenzen', (_name, source) => {
    for (const at of [0, 1, Math.floor(source.length / 2) + 1, source.length]) {
      const windows = readAll(source, at)
      expect(windows.join('')).toBe(source)
      for (const window of windows) {
        expect(window.length).toBeLessThanOrEqual(PLACE_CHARS)
        expect(countWords(window)).toBeLessThanOrEqual(PLACE_WORDS)
        expect(window).not.toMatch(/\p{Cs}/u)
      }
    }
  })
})
