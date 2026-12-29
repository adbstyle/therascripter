import { matchesWords, overviewCollator, queryWords, searchKey } from '../wordMatch'

const found = (parts: string[], query: string): boolean =>
  matchesWords(searchKey(parts), queryWords(query))

describe('wordMatch', () => {
  it('findet Teile, unabhängig von Reihenfolge und Gross- und Kleinschreibung', () => {
    expect(found(['Erstgespräch Januar', 'Lukas', 'Hofer'], 'hof ERST')).toBe(true)
  })

  it('behandelt Umlaute und ihre Umschreibung gleich', () => {
    expect(found(['Müller'], 'mueller')).toBe(true)
    expect(found(['Mueller'], 'müll')).toBe(true)
  })

  it('verlangt jedes Wort', () => {
    expect(found(['Erstgespräch', 'Hofer'], 'hofer zweit')).toBe(false)
  })

  it('findet kein Wort über die Grenze zweier Teile', () => {
    expect(found(['Anna', 'Berg'], 'annaberg')).toBe(false)
  })

  it('trifft ohne Anfrage alles', () => {
    expect(found(['x'], '   ')).toBe(true)
  })

  it('sortiert Ziffern nach ihrem Wert', () => {
    expect(['Sitzung 10', 'Sitzung 2'].sort(overviewCollator.compare)).toEqual([
      'Sitzung 2',
      'Sitzung 10'
    ])
  })
})
