// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMatcher, excerptRange, findPlaces } from '../aiSearch'
import { entryBody, formatEntry, pageAt, ENTRY_PAGE_CHARS } from '../aiReadFormat'
import type { AiReadableEntry } from '../AiReadService'

const entry = (patch: Partial<AiReadableEntry> = {}): AiReadableEntry => ({
  id: 'e1',
  type: 'audio',
  day: '2026-02-14',
  dayIsImport: false,
  readable: true,
  title: 'Titel',
  summary: null,
  transcript: '',
  dossiers: [{ publicId: 'AAAA-1111', speakers: [] }],
  ...patch
})

const found = (query: string, text: string): string[] =>
  createMatcher(query)!(text).map(({ start, end }) => text.slice(start, end))

describe('createMatcher (AK 1)', () => {
  it.each([
    ['Müller', 'mueller, MÜLLER', ['mueller', 'MÜLLER']],
    ['mueller', 'Mu\u0308ller', ['Mu\u0308ller']],
    ['Strasse', 'Straße', ['Straße']],
    ["geht's", 'geht’s', ['geht’s']],
    ['Burn-out', 'Burn\u2013out', ['Burn\u2013out']],
    ['Schl\u00adaf', 'Schlaf', ['Schlaf']],
    ['nicht gut', 'nicht \n gut', ['nicht \n gut']],
    ['angst', 'Prüfungsangst', ['angst']],
    ['(a+b)*', 'x (a+b)* y aab', ['(a+b)*']],
    ['Muller', 'Müller', []]
  ])('%j in %j', (query, text, expected) => {
    expect(found(query, text)).toEqual(expected)
  })

  it.each(['', ' ', 'a', '--', ' a ', '\u00ad\u00ad'])('%j sucht nichts', (query) => {
    expect(createMatcher(query)).toBeNull()
  })
})

describe('Ausschnitte (AK 3)', () => {
  it('trennt weder Platzhalter noch Emoji', () => {
    for (let pad = 0; pad < 60; pad++) {
      for (const filler of ['[PERSON 12]', '\u{1F600}']) {
        const side = filler.repeat(40)
        const text = `${'x'.repeat(pad)}${side}Fund${side}`
        const { start, end } = excerptRange(text, createMatcher('Fund')!(text)[0])
        const cut = text.slice(start, end)
        expect(cut.replaceAll(filler, '')).toMatch(/^x*Fund$/)
      }
    }
  })

  it('naher Fund zählt nicht doppelt; weitere Stellen mit Anzahl und Seiten', () => {
    const match = createMatcher('Fund')!
    const gap = ` ${'wort '.repeat(100)}\n`
    const places = findPlaces(
      entry({ title: 'Fund', transcript: `Fund Fund${gap}Fund${gap}Fund${gap}Fund${gap}Fund` }),
      match
    )!
    expect(places.inTitle).toBe(true)
    expect(places.excerpts).toHaveLength(3)
    expect(places.excerpts[0].text).toMatch(/^Fund Fund wort .* …$/)
    expect(places.excerpts[1].text).toMatch(/^… wort .* …$/)
    expect(places.more).toEqual({ count: 2, pages: [1] })
  })

  it('Überschriften und Feldgrenzen treffen nie', () => {
    const view = entry({ title: 'Ende', summary: 'gut', transcript: 'Anfang' })
    for (const query of ['Transkript', 'Zusammenfassung', 'gut Anfang', 'Text vorhanden']) {
      expect(findPlaces(view, createMatcher(query)!)).toBeNull()
    }
    expect(findPlaces(entry(), createMatcher('Kein Text')!)).toBeNull()
  })

  it('die genannte Seite enthält den Beginn des Funds', () => {
    const view = entry({
      summary: `Fund ${'s '.repeat(200)}`,
      transcript: `${'a'.repeat(ENTRY_PAGE_CHARS - 500)}\n${'Zeile Fund hier.\n'.repeat(60)}`
    })
    const places = findPlaces(view, createMatcher('Fund')!)!
    expect(places.excerpts[0]).toMatchObject({ field: 'summary', page: 1 })
    const { pages, transcriptStart } = entryBody(view)
    expect(pages.length).toBeGreaterThan(1)
    for (const { start } of createMatcher('Fund')!(view.transcript)) {
      const page = pageAt(pages, transcriptStart + start)
      const before = pages.slice(0, page - 1).join('').length
      expect(pages[page - 1].slice(transcriptStart + start - before)).toMatch(/^F/)
      expect(formatEntry(view, page)).toContain(pages[page - 1])
    }
    expect(places.more.pages).toContain(2)

    const across = entry({
      transcript: `${'b'.repeat(ENTRY_PAGE_CHARS - 40)} Fund\nstelle ${'d'.repeat(100)}`
    })
    const cut = findPlaces(across, createMatcher('Fund stelle')!)!
    expect(cut.excerpts[0].page).toBe(1)
    expect(formatEntry(across, 1)).toContain(' Fund\n')
    expect(formatEntry(across, 2)).toContain('stelle ')
  })
})
