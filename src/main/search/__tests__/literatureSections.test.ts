// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  buildLiteratureIndex,
  literatureEmbeddingText,
  literatureUnits
} from '../literatureSections'
import { buildSearchSections, sectionEmbeddingText, sectionIndexText } from '../chunker'
import { normalizeSearchText } from '../../../shared/utils/search-normalize'
import { LITERATURE_SLICE_CHARS } from '../../../shared/search-config'
import { readFixtureDocs, type FixtureDoc } from './chunker-fixture-docs'
import { DEFAULT_LITERATURE_DIR } from './literatureSet'

const build = (texts: string[]): ReturnType<typeof buildLiteratureIndex> =>
  buildLiteratureIndex(texts.flatMap((text, ord) => literatureUnits({ ord, text })))

/** The page texts of a reference article: one paragraph per page. */
function pagesOf(doc: FixtureDoc): string[] {
  return (doc.document.content as Array<{ content: Array<{ text: string }> }>).map((p) =>
    p.content.map((n) => n.text).join('')
  )
}

const slices = (index: ReturnType<typeof buildLiteratureIndex>): string[] =>
  index.sections.map((_, i) =>
    index.norm.subarray(index.offsets[i], index.offsets[i + 1]).toString('utf-8')
  )

describe('literature sections', () => {
  it('matches the sections and embedding text of the reference set (16 articles)', () => {
    const docs = readFixtureDocs(DEFAULT_LITERATURE_DIR)
    expect(docs).toHaveLength(16)
    for (const doc of docs) {
      const pages = pagesOf(doc)
      const expected = buildSearchSections({
        type: 'pdf',
        title: '',
        summary: null,
        document: doc.document
      })
      const index = build(pages)
      expect(
        index.sections.map((s) => s.units),
        doc.id
      ).toEqual(expected.map((s) => s.units.map((u) => [u.p, u.s, u.e])))
      expect(
        index.sections.map((s) => literatureEmbeddingText(s, (ord) => pages[ord])),
        doc.id
      ).toEqual(expected.map(sectionEmbeddingText))
      expect(slices(index), doc.id).toEqual(
        expected.map((s) => `${normalizeSearchText(sectionIndexText(s)).replace(/\n/g, ' ')}\n`)
      )
    }
  })

  it('offsets cut the original text; line breaks count as one space', () => {
    const text = 'Erste Zeile über Ängste.\nZweite Zeile: große Sorge.'
    const index = build(['', text])
    expect(index.sections).toEqual([{ units: [[1, 0, text.length]] }])
    expect(literatureEmbeddingText(index.sections[0], () => text)).toBe(
      `Bericht: ${text.replace('\n', ' ')}`
    )
    expect(slices(index)).toEqual(['erste zeile ueber aengste. zweite zeile: grosse sorge.\n'])
    expect(index.offsets[1]).toBe(index.norm.length)
  })

  it('gives an empty index for parts without words', () => {
    const index = build(['', ' \n '])
    expect(index.sections).toEqual([])
    expect([...index.offsets]).toEqual([0])
    expect(index.norm).toHaveLength(0)
  })

  it('lets a section cross a page border', () => {
    const index = build(['Ein kurzer Satz.', 'Noch ein kurzer Satz.'])
    expect(index.sections).toHaveLength(1)
    expect(index.sections[0].units.map(([part]) => part)).toEqual([0, 1])
  })

  it('splits a very long part in slices with offsets into the whole part', () => {
    const paragraph = 'Die Übung wirkt bei Angst und hilft beim Einschlafen. '.repeat(20).trim()
    const text = Array.from({ length: 280 }, (_, i) => `Absatz ${i}: ${paragraph}`).join('\n')
    expect(text.length).toBeGreaterThan(300_000)
    const units = literatureUnits({ ord: 0, text })
    let previous = 0
    for (const unit of units) {
      expect(unit.text).toBe(text.slice(unit.s, unit.e).replace(/\n/g, ' '))
      expect(unit.s).toBeGreaterThanOrEqual(previous)
      previous = unit.e
    }
    expect(previous).toBe(text.length)
    expect(units.map((u) => u.text).join(' ')).toBe(text.replace(/\n/g, ' '))
  })

  it('cuts a part without any space at the slice size', () => {
    const text = 'x'.repeat(LITERATURE_SLICE_CHARS + 10)
    expect(literatureUnits({ ord: 0, text }).map((u) => [u.s, u.e])).toEqual([
      [0, LITERATURE_SLICE_CHARS],
      [LITERATURE_SLICE_CHARS, text.length]
    ])
  })
})
