import { describe, it, expect } from 'vitest'
import {
  blockIndexAt,
  blocksPlainText,
  buildReaderBlocks,
  resolveLiteratureFocus,
  type ReaderBlock
} from '../literatureBlocks'
import { makeLiteratureText } from '../../test/literatureFixtures'
import type { LiteratureTextPart } from '../../../../shared/types/Literature'

const PARTS: LiteratureTextPart[] = [
  { ord: 0, text: 'Kapitel eins\nDie Behand-', missing: false },
  { ord: 1, text: 'lung beginnt mit einem', missing: false },
  { ord: 2, text: '', missing: false },
  { ord: 3, text: 'langen Gespräch.\nNeuer Absatz ohne Ende', missing: false },
  { ord: 4, text: '', missing: true },
  { ord: 5, text: 'kurz', missing: true },
  { ord: 6, text: '', missing: true },
  { ord: 7, text: 'danach geht es weiter.', missing: false }
]

const shape = (blocks: ReaderBlock[]): string[] =>
  blocks.map((block) => (block.kind === 'gap' ? `gap ${block.count}` : blocksPlainText([block])))

/** Every character of every part lies in exactly one segment, except removed hyphens. */
function expectFullCoverage(parts: LiteratureTextPart[], blocks: ReaderBlock[]): void {
  const segments = blocks.flatMap((block) => (block.kind === 'paragraph' ? block.segments : []))
  for (const part of parts) {
    const used = new Array<number>(part.text.length).fill(0)
    for (const segment of segments.filter((s) => s.part === part.ord)) {
      expect(part.text.slice(segment.start, segment.end)).toBe(segment.text)
      for (let i = segment.start; i < segment.end; i++) used[i]++
    }
    used.forEach((count, i) => {
      if (count === 1) return
      expect(count).toBe(0)
      expect(['\n', '-']).toContain(part.text[i])
    })
  }
}

describe('buildReaderBlocks', () => {
  it('joins across page breaks and blank pages, and marks missing text', () => {
    const blocks = buildReaderBlocks(PARTS, 'pdf')
    expect(shape(blocks)).toEqual([
      'Kapitel eins',
      'Die Behandlung beginnt mit einem langen Gespräch.',
      'Neuer Absatz ohne Ende',
      'gap 1',
      'kurz',
      'gap 2',
      'danach geht es weiter.'
    ])
    expectFullCoverage(PARTS, blocks)
    expect(new Set(blocks.map((block) => block.key)).size).toBe(blocks.length)
  })

  it('never joins the sections of an EPUB', () => {
    const blocks = buildReaderBlocks(PARTS.slice(0, 2), 'epub')
    expect(shape(blocks)).toEqual(['Kapitel eins', 'Die Behand-', 'lung beginnt mit einem'])
    expectFullCoverage(PARTS.slice(0, 2), blocks)
  })

  it('returns nothing for a work without parts', () => {
    expect(buildReaderBlocks([], 'pdf')).toEqual([])
    expect(blockIndexAt([], 0, 0)).toBe(-1)
  })

  it('finds the block of a position, also in a part without text', () => {
    const blocks = buildReaderBlocks(PARTS, 'pdf')
    expect(blockIndexAt(blocks, 0, 0)).toBe(0)
    expect(blockIndexAt(blocks, 0, PARTS[0].text.length)).toBe(1)
    expect(blockIndexAt(blocks, 2, 0)).toBe(1)
    expect(blockIndexAt(blocks, 3, 20)).toBe(2)
    expect(blockIndexAt(blocks, 4, 0)).toBe(3)
    expect(blockIndexAt(blocks, 6, 0)).toBe(5)
    expect(blockIndexAt(blocks, 99, 0)).toBe(blocks.length - 1)
  })
})

describe('resolveLiteratureFocus', () => {
  const focus = {
    passage: { gen: 1, part: 1, start: 0, end: 30 },
    marks: [{ start: 4, end: 10 }],
    snippet: 'Schlaf und Stimmung'
  }

  it('keeps the offsets for the same generation', () => {
    const text = makeLiteratureText(['eins', 'Der Schlaf und Stimmung'])
    expect(resolveLiteratureFocus(text, focus)).toEqual({
      passage: focus.passage,
      marks: focus.marks
    })
  })

  it('searches the snippet in the same part first and moves the marks', () => {
    const text = makeLiteratureText(['Schlaf und Stimmung', 'Am Anfang: schlaf und Stimmung'], {
      gen: 2
    })
    expect(resolveLiteratureFocus(text, focus)).toEqual({
      passage: { gen: 2, part: 1, start: 11, end: 30 },
      marks: [{ start: 11, end: 17 }]
    })
  })

  it('searches the whole work when the part no longer has it', () => {
    const text = makeLiteratureText(['Schlaf und Stimmung', 'anderes'], { gen: 2 })
    expect(resolveLiteratureFocus(text, focus)?.passage.part).toBe(0)
  })

  it('returns null when the place is gone', () => {
    expect(resolveLiteratureFocus(makeLiteratureText(['anderes'], { gen: 2 }), focus)).toBeNull()
  })
})
