import { wordFacts } from '../wordFacts'

describe('wordFacts', () => {
  it('unterscheidet Einzahl und Mehrzahl', () => {
    expect(wordFacts(1, 1)).toEqual(['1 Wort', '1 Pseudonymisierung'])
    expect(wordFacts(2, 2)).toEqual(['2 Wörter', '2 Pseudonymisierungen'])
  })

  it('nennt Pseudonymisierungen erst ab einer', () => {
    expect(wordFacts(0, 0)).toEqual(['0 Wörter'])
  })
})
