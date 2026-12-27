import { describe, it, expect } from 'vitest'
import { filterLiterature, prepareLiteratureFilter } from '../literatureFilter'
import { makeWork } from '../../test/literatureFixtures'

const prepared = prepareLiteratureFilter([
  makeWork({ id: 'w1', title: 'Über die Angst', author: 'Müller', year: 2019 }),
  makeWork({ id: 'w2', title: 'Schlaf und Stimmung', author: 'Keller', year: null })
])
const ids = (query: string): string[] => filterLiterature(prepared, query).map((work) => work.id)

describe('literatureFilter', () => {
  it('keeps the list and its order without a query', () => {
    expect(ids('  ')).toEqual(['w1', 'w2'])
  })

  it('matches every word in title, author or year', () => {
    expect(ids('angst 2019')).toEqual(['w1'])
    expect(ids('keller schlaf')).toEqual(['w2'])
    expect(ids('keller angst')).toEqual([])
  })

  it('ignores case and the spelling of umlauts', () => {
    expect(ids('MUELLER ueber')).toEqual(['w1'])
  })
})
