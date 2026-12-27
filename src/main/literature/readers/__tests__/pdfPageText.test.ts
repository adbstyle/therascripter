import { describe, it, expect } from 'vitest'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import { joinTextItems } from '../../../utils/pdf-text-join'
import { pageParagraphs } from '../pdfPageText'

/** One run of glyphs; `y` is the baseline, measured from the bottom. */
function item(str: string, x: number, y: number, size = 10, hasEOL = true): TextItem {
  return {
    str,
    dir: 'ltr',
    transform: [size, 0, 0, size, x, y],
    width: str.length * size * 0.5,
    height: size,
    fontName: 'f1',
    hasEOL
  }
}

const nonSpace = (text: string): string => text.replace(/[\s-]/g, '')

/** Text of the result equals the plain text of the page, apart from the page number. */
function expectNothingLost(items: TextItem[], pageNumber = ''): void {
  const plain = joinTextItems(items).replace(pageNumber, '')
  expect(nonSpace(pageParagraphs(items))).toBe(nonSpace(plain))
}

describe('pageParagraphs', () => {
  it('splits one column at an indent and at a larger distance', () => {
    const items = [
      item('Die Therapie beginnt mit', 50, 700),
      item('einem Gespräch.', 50, 688),
      item('Danach folgt die Anamnese', 62, 676),
      item('der Klientin.', 50, 664),
      item('Zum Schluss', 50, 636)
    ]
    expect(pageParagraphs(items)).toBe(
      'Die Therapie beginnt mit einem Gespräch.\nDanach folgt die Anamnese der Klientin.\nZum Schluss'
    )
    expectNothingLost(items)
  })

  it('reads two columns and keeps the second one together', () => {
    const items = [
      item('Die linke Spalte läuft', 50, 700),
      item('ohne Punkt weiter und', 50, 688),
      item('endet in der', 50, 676),
      item('rechten Spalte, die', 320, 700),
      item('nicht in Zeilen zerfällt.', 320, 688),
      item('Und noch ein Satz', 320, 676)
    ]
    expect(pageParagraphs(items)).toBe(
      'Die linke Spalte läuft ohne Punkt weiter und endet in der rechten Spalte, die nicht in Zeilen zerfällt. Und noch ein Satz'
    )
    expectNothingLost(items)
  })

  it('sets a heading apart, drops page numbers and joins hyphenated words', () => {
    const items = [
      item('12', 290, 800),
      item('Methoden', 50, 760, 16),
      item('Die Behand-', 50, 736),
      item('lung dauert lange.', 50, 724),
      item('- 13 -', 290, 40)
    ]
    expect(pageParagraphs(items)).toBe('Methoden\nDie Behandlung dauert lange.')
    expect(pageParagraphs(items)).not.toContain('12')
  })

  it('keeps a number that is not the first or last line', () => {
    const items = [item('Es waren', 50, 700), item('42', 50, 688), item('Personen.', 50, 676)]
    expect(pageParagraphs(items)).toBe('Es waren 42 Personen.')
  })

  it('keeps a superscript in its line', () => {
    const items = [
      item('Müller', 50, 700, 10, false),
      item('1', 80, 704, 6, false),
      item(' schreibt', 84, 700)
    ]
    expect(pageParagraphs(items)).toBe('Müller 1 schreibt')
    expectNothingLost(items)
  })

  it('breaks lines by the baseline when the end of line is missing', () => {
    const items = [item('Erste Zeile', 50, 700, 10, false), item('zweite', 50, 688, 10, false)]
    expect(pageParagraphs(items)).toBe('Erste Zeile zweite')
  })

  it('reads rotated text line by line', () => {
    const rotated = (str: string, x: number): TextItem => ({
      ...item(str, x, 100),
      transform: [0, 10, -10, 0, x, 100]
    })
    expect(pageParagraphs([rotated('eins', 50), rotated('zwei', 62)])).toBe('eins zwei')
  })

  it('returns an empty text for an empty page', () => {
    expect(pageParagraphs([])).toBe('')
  })
})
