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
    [
      'Umbruch trennt keinen Satz',
      'Anna weinte.\nSpäter hat Anna\nihre Schwester geschlagen, nämlich\nBerta.',
      '[PERSON] weinte.\nSpäter hat [PERSON]\nSchläge erhalten, und zwar von\n[PERSON].',
      null
    ],
    ['mehrere, anderer Satz dazwischen', 'Anna, Berta', '[PERSON] vor [PERSON]', null],
    [
      'mehrere, Passiv vertauscht nie',
      'Anna schlägt Berta.',
      '[PERSON] wird von [PERSON] geschlagen.',
      null
    ],
    [
      'mehrere, Sätze unverändert',
      'Anna schlägt Berta. Danach Ruhe.',
      '[PERSON] schlägt [PERSON]. Danach Streit.',
      'Anna schlägt Berta. Danach Streit.'
    ],
    [
      'mehrere, Sätze umgestellt',
      'Anna schlägt nachher. Berta weinte vorher.',
      '[PERSON] weinte vorher. [PERSON] schlägt nachher.',
      null
    ],
    [
      'mehrere, zwei gleiche Sätze',
      'Anna weinte. Berta weinte.',
      '[PERSON] weinte. [PERSON] weinte. Neu.',
      null
    ],
    ['Abkürzung trennt keinen Satz', 'Anna und Dr. Berta.', '[PERSON] von Dr. [PERSON].', null],
    ['mehrere, andere Anzahl', 'Anna, Berta', 'nur [PERSON]', null],
    ['stand nicht im alten Feld', 'leer', '[PERSON]', null],
    ['mit Nummer ohne Wortlaut bleibt', 'leer', '[PERSON 3]', '[PERSON 3]'],
    ['getippter Platzhalter bleibt', '[PERSON 1] und', '[PERSON 1]!', '[PERSON 1]!'],
    ['Sprecher', '[Mutter 2]: ja', '[Sprecher]: nein', '[Mutter 2]: nein'],
    ['ohne Platzhalter', 'Anna', 'Neu', 'Neu']
  ])('%s', (_name, old, next, expected) => {
    expect(restore(old, next)).toBe(expected)
  })

  it('ein Wortlaut im Feld, ein anderer im Transkript: nur unveränderte Stellen', () => {
    const old = redact.trace('Anna kam allein.')
    const transcript = redact.trace('[Person A]: Berta weinte lange.')
    expect(restoreField(old, '[PERSON] kam allein. [PERSON] weinte lange.', transcript)).toBeNull()
    expect(restoreField(old, '[PERSON] weinte lange.', transcript)).toBeNull()
    expect(restoreField(old, '[PERSON] kam allein. Danach Ruhe.', transcript)?.text).toBe(
      'Anna kam allein. Danach Ruhe.'
    )
  })

  it('mit Nummer: neu vergebene Nummer neben dem Klartext wird nie vertauscht', () => {
    const reused = createRedactor({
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
      snapshots: [{ '[PERSON 1]': 'Carla' }],
      blocklist: []
    })
    const old = reused.trace('[PERSON 1] schlägt Anna.')
    const next = '[PERSON 1] wird von [PERSON 1] geschlagen.'
    expect(restoreField(old, next, null, { '[PERSON 1]': 'Carla' })).toBeNull()
    expect(restoreField(old, next, null, null)).toBeNull()
    expect(
      restoreField(old, '[PERSON 1] schlägt [PERSON 1]. Neu.', null, { '[PERSON 1]': 'Carla' })
        ?.text
    ).toBe('[PERSON 1] schlägt Anna. Neu.')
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

describe('restoreField mit Nummer: unveränderte Stellen behalten ihren Wortlaut', () => {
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
  const rewrite = (old: string, next: string): string | undefined =>
    restoreField(chips.trace(old), next, null, { '[PERSON 1]': 'Anna' })?.text

  it.each([
    [
      'davor eingefügt',
      'Anna kam zu spät.',
      'Gespräch mit [PERSON 1]. [PERSON 1] kam zu spät.',
      'Gespräch mit [PERSON 1]. Anna kam zu spät.'
    ],
    ['erstes entfernt', '[PERSON 1] rief an. Anna weinte.', '[PERSON 1] weinte.', 'Anna weinte.'],
    [
      'vorne und hinten ergänzt',
      'Heute war Anna müde.',
      '[PERSON 1] zuerst. Heute war [PERSON 1] müde. Dann [PERSON 1].',
      '[PERSON 1] zuerst. Heute war Anna müde. Dann [PERSON 1].'
    ]
  ])('%s', (_name, old, next, expected) => {
    expect(rewrite(old, next)).toBe(expected)
  })
})

describe('mergeSnapshot', () => {
  const map: EntityMap = { a: entry('Anna', 1), b: entry('Berta', 2) }

  it('nur neue Token bekommen die heutige Bedeutung, unaufgelöste bleiben es', () => {
    expect(mergeSnapshot('[PERSON 1] [PERSON 2]', '[PERSON 2]', null, map)).toEqual({
      '[PERSON 1]': 'Anna'
    })
  })

  it('eine festgehaltene Bedeutung eines alten Tokens bleibt, alte Einträge auch', () => {
    const previous = { '[PERSON 1]': 'Carla', '[ORT 1]': 'Uster' }
    expect(mergeSnapshot('[PERSON 1]', '[PERSON 1]', previous, map)).toEqual(previous)
  })

  it('eine neu vergebene Nummer verdrängt den alten Wortlaut nicht', () => {
    const previous = { '[PERSON 1]': 'Carla Muster' }
    const first = mergeSnapshot('Neu', '[PERSON 1]', previous, map)
    const second = mergeSnapshot('Mit [PERSON 1]', 'Neu', first, map)
    expect(second).toEqual({ '[PERSON 1]': 'Anna', '[PERSON 1]#1': 'Carla Muster' })
    // Auch die Namensteile bleiben geschwärzt
    const after = createRedactor({
      document: null,
      entityMap: {},
      snapshots: [second!],
      blocklist: []
    })
    expect(after('Carla und Muster')).toBe('[PERSON] und [PERSON]')
  })

  it('nichts festzuhalten: null', () => {
    expect(mergeSnapshot('Text', 'Text', null, null)).toBeNull()
  })
})
