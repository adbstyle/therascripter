// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { formatLiteratureSearch, formatWorkList, formatWorkText } from '../aiLiteratureFormat'
import type { AiSemanticStatus, AiWorkItem, AiWorkState } from '../AiLiteratureService'

const state = (patch: Partial<AiWorkState> = {}): AiWorkState => ({
  text: 'full',
  rebuilding: false,
  searchPending: false,
  ...patch
})

const work = (patch: Partial<AiWorkItem> = {}): AiWorkItem => ({
  id: 'w1',
  title: 'Ein\nBuch',
  author: '',
  year: null,
  words: 123456,
  state: state(),
  direct: true,
  entries: [],
  ...patch
})

const list = (item: AiWorkItem): string =>
  formatWorkList('AAAA-BBBB', 1, { total: 1, pages: 1, items: [item] })

describe('Antworttexte zur Fachliteratur (#284)', () => {
  it('fehlende Angaben, Zeilenumbrüche im Titel, gerundeter Umfang', () => {
    const text = list(work())
    expect(text).toContain(
      "Ein Buch\nAutor: nicht erfasst\nJahr: nicht erfasst\nWerk-ID: w1\nVerknüpft mit: Patientendossier\nUmfang: rund 120'000 Wörter\nZustand: vollständig lesbar"
    )
  })

  it('mehr als 20 Einträge werden gezählt', () => {
    const entries = Array.from({ length: 23 }, (_, i) => `e${i}`)
    const text = list(work({ direct: false, entries }))
    expect(text).toContain('Verknüpft mit: Einträge e0, ')
    expect(text).toContain('e19 und 3 weitere')
    expect(text).not.toContain('e20')
  })

  it('jeder Zustand', () => {
    const line = (patch: Partial<AiWorkState>): string => list(work({ state: state(patch) }))
    expect(line({ text: 'partial' })).toContain('Zustand: teilweise lesbar')
    for (const text of ['none', 'failed'] as const) {
      expect(line({ text })).toContain('Zustand: nicht lesbar')
      expect(line({ text })).not.toContain('Umfang')
    }
    expect(line({ text: 'pending', searchPending: true })).toMatch(
      /Zustand: noch in Aufbereitung, Text noch nicht verfügbar$/
    )
    expect(line({ rebuilding: true, searchPending: true })).toContain(
      'vollständig lesbar; Therascript erkennt den Text gerade neu, der bisherige bleibt lesbar; für die Suche noch nicht vollständig aufbereitet'
    )
  })

  it('jeder Stand der Suche; Lesen und Suchen nennen nie eine Seite', () => {
    const search = (semantic: AiSemanticStatus): string =>
      formatLiteratureSearch({
        total: 2,
        incomplete: 1,
        semantic,
        works: [
          {
            ...work(),
            stand: '1',
            places: [{ at: 3, chapters: [], outside: false, kind: 'semantic', text: 'a\nb' }]
          }
        ]
      })
    expect(search('complete')).toContain('- Stelle 3, nach Bedeutung: a b')
    expect(search('complete')).not.toContain('Nur nach genauen')
    expect(search('starting')).toContain('startet noch')
    expect(search('unavailable-processing')).toContain('verarbeitet gerade')
    for (const status of ['model-missing', 'tool-blocked', 'error', 'superseded'] as const) {
      expect(search(status)).toContain('steht gerade nicht zur Verfügung')
    }
    const read = formatWorkText({
      kind: 'text',
      head: work(),
      stand: '1',
      teil: 1,
      teile: 2,
      text: 'Text',
      missing: 0
    })
    expect(read).toContain(
      'Teil 1 von 2. Weiter mit literatur_lesen, ganzes_werk true, teil 2 und stand 1.'
    )
    expect(read.endsWith('\n\nText')).toBe(true)
    for (const answer of [read, search('complete')]) expect(answer).not.toMatch(/Seite \d/)
  })

  it('Kapitel im Treffer: höchstens drei, lange Titel gekürzt', () => {
    const long = `${'x'.repeat(98)}😀 Ende`
    const chapters = [1, 2, 3, 4].map((number) => ({ number, path: ['Teil', long] }))
    const text = formatLiteratureSearch({
      total: 1,
      incomplete: 0,
      semantic: 'complete',
      works: [
        {
          ...work(),
          stand: '1',
          places: [{ at: 0, chapters, outside: false, kind: 'exact', text: 'a' }]
        }
      ]
    })
    expect(text).toContain(`Kapitel 1 (Teil > ${'x'.repeat(98)}…) oder Kapitel 2`)
    expect(text).toContain('…) und weitere, Wortlaut: a')
    expect(text).not.toContain('Kapitel 4')
    expect(text).not.toMatch(/\p{Cs}/u)
  })
})
