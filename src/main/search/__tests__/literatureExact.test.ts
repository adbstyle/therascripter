// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { literatureBm25, scanLiterature } from '../literatureExact'
import { assembleLiteratureIndex, normalizeSection } from '../literatureSections'
import { findExactCandidates, parseQuery } from '../exactSearch'
import { addIndexedSession, createIndexService, createSearchTestDb, indexAll } from './helpers'

const SECTIONS = [
  'Angst und Schlaf hängen oft zusammen.',
  'Die Prüfungsangst nahm ab, der Schlaf blieb.',
  'Über Ängste sprechen hilft. Angst, Angst, Angst.',
  'Ein Abschnitt ganz ohne das Gesuchte: ok'
]

function scan(texts: string[], query: string): ReturnType<typeof scanLiterature> {
  const index = assembleLiteratureIndex(
    texts.map(() => ({ units: [] })),
    texts.map((t) => normalizeSection([t]))
  )
  const terms = parseQuery(query).terms.map((t) => Buffer.from(t, 'utf-8'))
  return scanLiterature(index.norm, index.offsets, terms)
}

const ords = (query: string, texts = SECTIONS): number[] =>
  scan(texts, query).hits.map((h) => h.ord)

describe('literature exact scan', () => {
  it('finds the same sections as the exact search of the sessions', () => {
    const db = createSearchTestDb()
    const docs = new Map<string, unknown>()
    SECTIONS.forEach((text, i) =>
      addIndexedSession(db, docs, { id: `s${i}`, type: 'pdf', title: `Titel ${i}` }, [{ text }])
    )
    indexAll(createIndexService(db, docs))
    for (const query of [
      'angst schlaf',
      'ANGST',
      'aengste',
      'Ängste',
      'prüfung schlaf',
      'ok',
      'nirgends'
    ]) {
      const expected = findExactCandidates(db, parseQuery(query))
        .candidates.filter((c) => c.field === 'body')
        .map((c) => Number(c.sessionId.slice(1)))
        .sort()
      expect(ords(query), query).toEqual(expected)
    }
    db.close()
  })

  it('needs every term in the same section', () => {
    expect(ords('angst schlaf')).toEqual([0, 1])
    expect(ords('angst gesuchte')).toEqual([])
  })

  it('finds one and two characters', () => {
    expect(ords('ok')).toEqual([3])
    expect(ords('b')).toEqual([1, 2, 3])
  })

  it('finds a term at the start and the end of a section, never across sections', () => {
    expect(ords('erster', ['erster Teil', 'zweiter Teil ende'])).toEqual([0])
    expect(ords('ende', ['erster Teil', 'zweiter Teil ende'])).toEqual([1])
    expect(ords('teilzweiter', ['erster Teil', 'zweiter Teil'])).toEqual([])
  })

  it('counts term and document frequencies, the latter only with a hit', () => {
    const one = scan(SECTIONS, 'angst')
    expect(one.hits.map((h) => h.tf)).toEqual([[1], [1], [3]])
    expect(one.df).toEqual([3])
    expect(one.count).toBe(4)
    expect(scan(SECTIONS, 'angst schlaf').df).toEqual([3, 2])
    expect(scan(SECTIONS, 'angst gesuchte').df).toEqual([0, 0])
  })

  it('orders by BM25 for one and two terms, smaller is better', () => {
    const rank = (query: string): number[] => {
      const result = scan(SECTIONS, query)
      const stats = { ...result, avgLength: result.length / result.count }
      return result.hits
        .map((h) => ({ ord: h.ord, score: literatureBm25(h.tf, 50, stats) }))
        .sort((a, b) => a.score - b.score || a.ord - b.ord)
        .map((h) => h.ord)
    }
    expect(rank('angst')).toEqual([2, 0, 1])
    expect(rank('angst schlaf')).toEqual([0, 1])
  })

  it('returns nothing for an empty index or no term', () => {
    expect(ords('angst', [])).toEqual([])
    expect(ords('  ')).toEqual([])
  })
})
