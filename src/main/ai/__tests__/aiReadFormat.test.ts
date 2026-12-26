// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  AI_PLACEHOLDER_NOTE,
  ENTRY_PAGE_CHARS,
  formatEntry,
  formatEntryList,
  formatMasterData,
  paginate
} from '../aiReadFormat'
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

describe('paginate', () => {
  it.each([
    ['Zeilen', 'abc def\n'.repeat(20)],
    ['Leerraum', 'wort '.repeat(40)],
    ['ohne Trennung', 'x'.repeat(95)],
    ['Emoji', '\u{1F600}'.repeat(40)]
  ])('%s: ergibt zusammen den Text', (_name, text) => {
    const pages = paginate(text, 31)
    expect(pages.join('')).toBe(text)
    for (const page of pages) expect(page.length).toBeLessThanOrEqual(31)
    for (const page of pages) expect(page).not.toMatch(/^[\uDC00-\uDFFF]/)
  })

  it('schneidet nicht in einem Platzhalter', () => {
    const pages = paginate('aaaaaaaa [PERSON 12] bbbb', 18)
    expect(pages.join('')).toBe('aaaaaaaa [PERSON 12] bbbb')
    expect(pages[0]).toBe('aaaaaaaa ')
  })
})

describe('Texte', () => {
  it('Stammdaten unverändert, leere benannt', () => {
    expect(formatMasterData('AAAA-1111', { diagnoses: ' F32.1 \n', medication: '' })).toBe(
      'Patientendossier AAAA-1111\n\nDiagnosen:\n F32.1 \n\n\nMedikation:\nKeine Medikation erfasst.'
    )
  })

  it('Eintrag: Hinweis und Kopf auf jeder Seite (PC 3)', () => {
    const view = entry({ summary: 'Kurz', transcript: 'Satz.\n'.repeat(10_000) })
    const first = formatEntry(view, 1) as string
    const second = formatEntry(view, 2) as string
    expect(first).toContain('Seite 1 von 2. Weiter mit eintrag_lesen und seite 2.')
    expect(second).toContain('Seite 2 von 2.')
    expect(second).not.toContain('Weiter mit')
    for (const text of [first, second]) {
      expect(text).toContain(AI_PLACEHOLDER_NOTE)
      expect(text).toContain('Titel: Titel')
      expect(text.length).toBeLessThan(ENTRY_PAGE_CHARS + 1000)
    }
    expect(formatEntry(view, 3)).toEqual({ lastPage: 2 })
  })

  it('ohne Zusammenfassung, Sprecher und Text', () => {
    const text = formatEntry(entry(), 1) as string
    expect(text).toContain('Patientendossiers: AAAA-1111\n')
    expect(text).toContain('Transkript:\nKein Text vorhanden.')
    expect(text).not.toContain('Zusammenfassung')
    expect(text).not.toContain('Seite ')
  })

  it('Liste', () => {
    const text = formatEntryList('AAAA-1111', 1, {
      total: 2,
      pages: 1,
      items: [
        entry(),
        { id: 'e2', type: 'pdf', day: '2026-05-03', dayIsImport: true, readable: false }
      ]
    })
    expect(text).toContain('2 Einträge mit fertigem Transkript')
    expect(text).toContain(AI_PLACEHOLDER_NOTE)
    expect(text).toContain(
      'Dokument vom 03.05.2026 (Tag des Imports, kein Dokumentdatum erfasst)\nEintrags-ID: e2\nTherascript kann diesen Eintrag nicht lesen.'
    )
  })
})
