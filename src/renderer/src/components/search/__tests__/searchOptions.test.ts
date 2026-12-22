import { describe, it, expect } from 'vitest'
import { hitLabel } from '../searchOptions'
import { exactHit } from './searchFixtures'

/** #257 — Stelle eines Treffers mit dem Namen des zugeordneten Sprechers. */
describe('hitLabel', () => {
  const NAMES = { B: 'Klient:in 1' }

  it('nennt den zugeordneten Sprecher mit seinem Namen', () => {
    expect(hitLabel(exactHit(), 'audio', NAMES)).toBe('Klient:in 1 · 00:14:32')
  })

  it('behält das Label ohne Namen und ohne Zuordnung dieses Sprechers', () => {
    expect(hitLabel(exactHit(), 'audio')).toBe('Person B · 00:14:32')
    expect(hitLabel(exactHit(), 'audio', { A: 'Therapeut:in 1' })).toBe('Person B · 00:14:32')
  })

  it('lässt ein unbekanntes Muster unverändert', () => {
    const hit = exactHit({ label: { speaker: 'Moderation', timestamp: '00:14:32' } })
    expect(hitLabel(hit, 'audio', NAMES)).toBe('Moderation · 00:14:32')
  })

  it('bleibt ohne Sprecher bei Zeit, Feld bzw. Art des Dokuments', () => {
    expect(hitLabel(exactHit({ label: { timestamp: '00:14:32' } }), 'audio', NAMES)).toBe(
      '00:14:32'
    )
    expect(hitLabel(exactHit({ label: {} }), 'pdf', NAMES)).toBe('Textstelle')
    expect(hitLabel(exactHit({ field: 'summary' }), 'audio', NAMES)).toBe('Zusammenfassung')
  })
})
