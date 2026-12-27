import { describe, it, expect } from 'vitest'
import { joinLines, keepsText, PAGE_NUMBER_LINE, type JoinLine } from '../joinLines'

const line = (text: string, y1: number, x0 = 0, size = 10, half?: number): JoinLine => ({
  text,
  x0,
  y0: y1 - size,
  y1,
  half
})
const join = (lines: JoinLine[], sizeTolerance = 0.12): string =>
  joinLines(lines, { sizeTolerance })

describe('joinLines', () => {
  it('joins lines and starts a paragraph after a larger distance', () => {
    const lines = [line('eins', 12), line('zwei', 24), line('drei', 36), line('vier', 60)]
    expect(join(lines)).toBe('eins zwei drei\nvier')
  })

  it('starts a paragraph at an indent only after the end of a sentence', () => {
    expect(join([line('Ende.', 12), line('Neu', 24, 15)])).toBe('Ende.\nNeu')
    expect(join([line('offen', 12), line('weiter', 24, 15)])).toBe('offen weiter')
  })

  it('tolerates 12 % size difference for a PDF and 35 % for recognised text', () => {
    const lines = [line('a', 12, 0, 10), line('b', 24, 0, 13)]
    expect(join(lines, 0.12)).toBe('a\nb')
    expect(join(lines, 0.35)).toBe('a b')
  })

  it('removes a hyphen before a lowercase start only', () => {
    expect(join([line('Behand-', 12), line('lung', 24)])).toBe('Behandlung')
    expect(join([line('Baden-', 12), line('Württemberg', 24)])).toBe('Baden- Württemberg')
    expect(join([line('Ein-', 12), line('und Ausgang', 24)])).toBe('Ein- und Ausgang')
  })

  it('continues a sentence in the next column or half and restarts the left edge there', () => {
    const column = [line('a.', 600), line('offen', 612), line('weiter', 100, 300)]
    expect(join([...column, line('noch', 112, 300)])).toBe('a. offen weiter noch')
    expect(join([line('Schluss.', 612), line('Neu', 100, 300)])).toBe('Schluss.\nNeu')
    expect(join([line('offen', 100, 0, 10, 0), line('weiter', 160, 300, 10, 1)])).toBe(
      'offen weiter'
    )
  })

  it('returns an empty text for no lines', () => {
    expect(join([])).toBe('')
  })
})

describe('keepsText', () => {
  it('ignores white space, hyphens and dropped lines', () => {
    expect(keepsText('Behandlung', 'Behand- lung 12', ['12'])).toBe(true)
  })

  it('fails below 98 percent', () => {
    expect(keepsText('a'.repeat(97), 'a'.repeat(100))).toBe(false)
    expect(keepsText('a'.repeat(98), 'a'.repeat(100))).toBe(true)
  })
})

describe('PAGE_NUMBER_LINE', () => {
  it.each(['12', '- 12 -', '— xiv —'])('matches %s', (text) => {
    expect(PAGE_NUMBER_LINE.test(text)).toBe(true)
  })

  it.each(['12 Patienten', '12345', 'Seite 3'])('does not match %s', (text) => {
    expect(PAGE_NUMBER_LINE.test(text)).toBe(false)
  })
})
