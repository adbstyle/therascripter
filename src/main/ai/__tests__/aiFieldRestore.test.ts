// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { mergeSnapshot, restoreField } from '../aiFieldRestore'
import { createRedactor } from '../aiRedaction'
import type { EntityMap } from '../../../shared/types'

const redact = createRedactor({
  document: { type: 'doc', content: [] },
  entityMap: {},
  snapshots: [],
  blocklist: ['Anna', 'Berta'].map((term) => ({ term, placeholderType: 'PERSON' as const }))
})
const restore = (old: string, next: string): string | null =>
  restoreField(redact.trace(old), next)?.text ?? null

const entry = (original: string, number: number): EntityMap[string] => ({
  original,
  placeholder: `[PERSON ${number}]`,
  type: 'PERSON',
  source: 'ner'
})

describe('restoreField', () => {
  it.each([
    ['ein Wortlaut, überall', 'Anna kam', '[PERSON] und [PERSON]', 'Anna und Anna'],
    ['mehrere, gleiche Anzahl', 'Anna, Berta', '[PERSON] vor [PERSON]', 'Anna vor Berta'],
    ['mehrere, andere Anzahl', 'Anna, Berta', 'nur [PERSON]', null],
    ['stand nicht im alten Feld', 'leer', '[PERSON]', null],
    ['mit Nummer ohne Wortlaut bleibt', 'leer', '[PERSON 3]', '[PERSON 3]'],
    ['getippter Platzhalter bleibt', '[PERSON 1] und', '[PERSON 1]!', '[PERSON 1]!'],
    ['Sprecher', '[Mutter 2]: ja', '[Sprecher]: nein', '[Mutter 2]: nein'],
    ['ohne Platzhalter', 'Anna', 'Neu', 'Neu']
  ])('%s', (_name, old, next, expected) => {
    expect(restore(old, next)).toBe(expected)
  })

  it('mit Nummer: k-tes Vorkommen, weitere bleiben Platzhalter', () => {
    const chips = createRedactor({
      document: {
        type: 'doc',
        content: [
          {
            type: 'placeholderChip',
            attrs: { original: 'Anna', type: 'PERSON', number: 1, entityId: 'p1' }
          }
        ]
      },
      entityMap: {},
      snapshots: [],
      blocklist: []
    })
    expect(restoreField(chips.trace('Anna allein'), '[PERSON 1] mit [PERSON 1]')).toEqual({
      text: 'Anna mit [PERSON 1]',
      spans: [[0, 4]]
    })
  })
})

describe('mergeSnapshot', () => {
  const map: EntityMap = { a: entry('Anna', 1), b: entry('Berta', 2) }

  it('neue und früher unaufgelöste Token bekommen die heutige Bedeutung', () => {
    expect(mergeSnapshot('[PERSON 1] [PERSON 2]', '[PERSON 2]', null, map)).toEqual({
      '[PERSON 1]': 'Anna',
      '[PERSON 2]': 'Berta'
    })
  })

  it('eine festgehaltene Bedeutung eines alten Tokens bleibt, alte Einträge auch', () => {
    const previous = { '[PERSON 1]': 'Carla', '[ORT 1]': 'Uster' }
    expect(mergeSnapshot('[PERSON 1]', '[PERSON 1]', previous, map)).toEqual(previous)
  })

  it('nichts festzuhalten: null', () => {
    expect(mergeSnapshot('Text', 'Text', null, null)).toBeNull()
  })
})
