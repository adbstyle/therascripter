import { describe, it, expect } from 'vitest'
import { buildReadingText, readingOffset } from '../../../../shared/utils/literatureReading'
import { blocksPlainText, buildReaderBlocks } from '../literatureBlocks'

const part = (
  ord: number,
  text: string,
  missing = false
): { ord: number; text: string; missing: boolean } => ({ ord, text, missing })

describe('buildReadingText (#284)', () => {
  it('joins a hyphenated word and a sentence across pages, past a blank page', () => {
    const { text, starts } = buildReadingText(
      [part(0, 'Erster.\nDie Thera-'), part(1, ''), part(2, 'pie wirkt und'), part(3, 'bleibt.')],
      'pdf'
    )
    expect(text).toBe('Erster.\nDie Therapie wirkt und bleibt.')
    expect(text.slice(readingOffset(starts, 2, 0)!, readingOffset(starts, 2, 3)!)).toBe('pie')
    expect(text.slice(starts[0].at, starts[0].at + starts[0].length)).toBe('Erster.\nDie Thera')
    expect(readingOffset(starts, 0, 999)).toBe(starts[0].length)
    expect(readingOffset(starts, 1, 0)).toBeNull()
  })

  it('never joins across a missing part and keeps its short text', () => {
    expect(buildReadingText([part(0, 'und'), part(1, '', true), part(2, 'so')], 'pdf').text).toBe(
      'und\nso'
    )
    expect(
      buildReadingText([part(0, 'und'), part(1, 'kurz', true), part(2, 'so')], 'pdf').text
    ).toBe('und\nkurz\nso')
  })

  it('starts a new paragraph for every EPUB section', () => {
    expect(buildReadingText([part(0, 'und'), part(1, 'so')], 'epub').text).toBe('und\nso')
  })

  it('has the same paragraphs as the reader', () => {
    const parts = [
      part(0, 'Anfang-'),
      part(1, 'und weiter'),
      part(2, ''),
      part(3, 'hier.\nNeu und'),
      part(4, 'rest', true),
      part(5, 'dann')
    ]
    expect(buildReadingText(parts, 'pdf').text).toBe(
      blocksPlainText(buildReaderBlocks(parts, 'pdf')).replace(/\n\n/g, '\n')
    )
  })
})
