import { describe, expect, it } from 'vitest'
import {
  cleanRole,
  MAX_ROLE_LENGTH,
  normalizeRole,
  OWNER_ROLE,
  PRESET_ROLES,
  roleProblem,
  SELF_NAME,
  THERAPIST_ROLE
} from '../speakerRoles'

describe('PRESET_ROLES', () => {
  it('lists the preset roles in order', () => {
    expect(PRESET_ROLES).toEqual([
      'Klient:in',
      'Therapeut:in',
      'Partner:in',
      'Mutter',
      'Vater',
      'Kind',
      'Geschwister',
      'Grossmutter',
      'Grossvater',
      'Angehörige:r',
      'Fachperson'
    ])
  })

  it('names the owner, the therapist and the user', () => {
    expect(OWNER_ROLE).toBe('Klient:in')
    expect(THERAPIST_ROLE).toBe('Therapeut:in')
    expect(SELF_NAME).toBe('Therapeut:in 1')
  })

  it('accepts every preset role', () => {
    for (const role of PRESET_ROLES) expect(roleProblem(role)).toBeNull()
  })
})

describe('normalizeRole', () => {
  it('ignores case and surrounding spaces', () => {
    expect(normalizeRole('  STIEFVATER ')).toBe(normalizeRole('Stiefvater'))
  })

  it('has no umlaut rule', () => {
    expect(normalizeRole('Mueller')).not.toBe(normalizeRole('Müller'))
  })

  it('treats decomposed and composed input alike', () => {
    expect(normalizeRole('Angeho\u0308rige:r')).toBe(normalizeRole('Angehörige:r'))
  })
})

describe('cleanRole', () => {
  it('removes invisible characters and surrounding spaces', () => {
    expect(cleanRole('  Stiefvater\u200B ')).toBe('Stiefvater')
  })

  it('collapses spaces of any kind between words', () => {
    for (const role of ['Co  Therapeut', 'Co\u00A0Therapeut', 'Co \u200B\u2009\u3000Therapeut']) {
      expect(cleanRole(role)).toBe('Co Therapeut')
    }
  })
})

describe('roleProblem', () => {
  it('accepts a custom role', () => {
    expect(roleProblem('Stiefvater')).toBeNull()
  })

  it('rejects an empty role', () => {
    expect(roleProblem(' \u200B ')).toBe('empty')
  })

  it('allows at most 40 characters', () => {
    expect(MAX_ROLE_LENGTH).toBe(40)
    expect(roleProblem('x'.repeat(40))).toBeNull()
    expect(roleProblem('x'.repeat(41))).toBe('too-long')
  })

  it('rejects control characters, line separators and square brackets', () => {
    for (const role of [
      'a\nb',
      'a\tb',
      'a\u2028b',
      'a\u2029b',
      'a\u0085b',
      '[Mutter]',
      'Mutter]'
    ]) {
      expect(roleProblem(role)).toBe('invalid-chars')
    }
  })

  it('rejects invisible format characters that would tell two equal names apart', () => {
    for (const role of ['Mutter\u00AD', 'Mut\u202Eter', 'Klient:in\u2060', '\u00AD']) {
      expect(roleProblem(role)).toBe('invalid-chars')
    }
  })

  it('reserves every placeholder type', () => {
    for (const role of [
      'Person',
      'ort',
      ' ORGANISATION ',
      'Datum',
      'Kontakt',
      'Medizinisch',
      'Sonstiges'
    ]) {
      expect(roleProblem(role)).toBe('reserved')
    }
  })
})
