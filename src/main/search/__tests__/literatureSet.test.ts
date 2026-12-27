import { describe, it, expect } from 'vitest'
import {
  literatureVerdict,
  queriesOfLanguage,
  sectionsOfLanguage,
  targetFromCi,
  type Language
} from './literatureSet'
import type { ReferenceRun, ReferenceSection } from './referenceSet'

const verdict = (de: number, en: number): ReturnType<typeof literatureVerdict> =>
  literatureVerdict({ ndcg10: de }, { ndcg10: en })

describe('literatureVerdict', () => {
  it('is viable when German reaches the target and English is at most 10 % below German', () => {
    expect(verdict(0.52, 0.468).viable).toBe(true)
    expect(verdict(0.7, 0.63).viable).toBe(true)
    expect(verdict(0.6, 0.8).viable).toBe(true)
  })

  it('is not viable below the German target', () => {
    expect(verdict(0.519, 0.6)).toMatchObject({ viable: false, deReachesTarget: false })
  })

  it('measures English against the German value, not against the target', () => {
    expect(verdict(0.7, 0.6)).toMatchObject({
      viable: false,
      enCloseToDe: false,
      enCloseToTarget: true
    })
  })

  it('floors the lower CI bound to two decimals', () => {
    expect(targetFromCi([0.5799, 0.7])).toBe(0.57)
    expect(targetFromCi([0.57, 0.7])).toBe(0.57)
  })
})

describe('language filters', () => {
  const section = (chunkId: number, sessionId: string): ReferenceSection => ({
    chunkId,
    sessionId,
    field: 'body',
    ord: 0,
    paraFrom: 0,
    paraTo: 0,
    units: []
  })
  const query = (id: string): ReferenceRun['queries'][number] => ({
    id,
    type: 'thema',
    text: id,
    cosines: [0.1, 0.2],
    exact: [
      { chunkId: 1, bm25: -1 },
      { chunkId: 2, bm25: -2 }
    ]
  })
  const run: ReferenceRun = {
    sections: [section(1, 'de1'), section(2, 'en1')],
    sortDays: {},
    queries: [query('q1'), query('q2')]
  }
  const languages = new Map<string, Language>([
    ['q1', 'de'],
    ['q2', 'en'],
    ['de1', 'de'],
    ['en1', 'en']
  ])

  it('keeps the whole corpus when filtering queries', () => {
    const en = queriesOfLanguage(run, languages, 'en')
    expect(en.queries.map((q) => q.id)).toEqual(['q2'])
    expect(en.sections).toHaveLength(2)
  })

  it('drops sections, cosines and exact hits of the other language', () => {
    const en = sectionsOfLanguage(run, languages, 'en')
    expect(en.sections.map((s) => s.chunkId)).toEqual([2])
    expect(en.queries).toHaveLength(2)
    expect(en.queries[0].cosines).toEqual([0.2])
    expect(en.queries[0].exact).toEqual([{ chunkId: 2, bm25: -2 }])
  })
})
