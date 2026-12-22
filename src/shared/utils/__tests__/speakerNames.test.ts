import { describe, expect, it } from 'vitest'
import type { SpeakerView } from '../../types/Speakers'
import {
  resolveSpeakerName,
  speakerKeyFromLabel,
  speakerNamesOf,
  speakerScopeNote
} from '../speakerNames'

describe('speakerNamesOf', () => {
  it('maps every assigned speaker to the name', () => {
    const view: SpeakerView = {
      dossierId: 'd1',
      dossierCount: 1,
      speakers: {
        A: { name: 'Therapeut:in 1', source: 'user', personId: null },
        B: { name: 'Klient:in 1', source: 'system', personId: 'p1' }
      }
    }
    expect(speakerNamesOf(view)).toEqual({ A: 'Therapeut:in 1', B: 'Klient:in 1' })
  })

  it('is empty without assignments', () => {
    expect(speakerNamesOf({ dossierId: null, dossierCount: 0, speakers: {} })).toEqual({})
  })
})

describe('resolveSpeakerName', () => {
  it('returns the assigned name', () => {
    expect(resolveSpeakerName('A', 'Person A', { A: 'Klient:in 1' })).toBe('Klient:in 1')
  })

  it('falls back for an unassigned speaker', () => {
    expect(resolveSpeakerName('B', 'Person B', { A: 'Klient:in 1' })).toBe('Person B')
  })

  it('ignores inherited object properties', () => {
    expect(resolveSpeakerName('constructor', 'Person X', {})).toBe('Person X')
  })

  it('falls back without a speaker key or without names', () => {
    expect(resolveSpeakerName(null, 'Person A', { A: 'x' })).toBe('Person A')
    expect(resolveSpeakerName('A', 'Person A')).toBe('Person A')
  })
})

describe('speakerScopeNote', () => {
  const anna = { id: 'anna', firstName: 'Anna', lastName: 'Meier' }
  const ben = { id: 'ben', firstName: 'Ben', lastName: 'Meier' }
  const cleo = { id: 'cleo', firstName: 'Cleo', lastName: 'Meier' }
  const base = {
    form: 'markdown' as const,
    viewMode: 'pseudonymized' as const,
    speakerNames: { A: 'Klient:in 1' },
    dossiers: [anna, ben],
    dossierId: 'anna'
  }

  it('names the dossier in the Klartext view, in both forms', () => {
    for (const form of ['text', 'markdown'] as const) {
      expect(speakerScopeNote({ ...base, form, viewMode: 'plain' })).toBe(
        'Sprechernamen aus der Sicht von «Patientendossier: Anna Meier».'
      )
    }
  })

  it('pseudonymized markdown refers to the number of the dossier heading', () => {
    expect(speakerScopeNote({ ...base, dossierId: 'ben' })).toBe(
      'Sprechernamen aus der Sicht von «Patientendossier 2».'
    )
  })

  it('pseudonymized text only says how many dossiers there are', () => {
    expect(speakerScopeNote({ ...base, form: 'text' })).toBe(
      'Sprechernamen aus der Sicht eines von 2 Patientendossiers.'
    )
    expect(speakerScopeNote({ ...base, form: 'text', dossiers: [anna, ben, cleo] })).toBe(
      'Sprechernamen aus der Sicht eines von 3 Patientendossiers.'
    )
  })

  it('is null below two dossiers, without assigned speakers or for an unknown dossier', () => {
    for (const form of ['text', 'markdown'] as const) {
      for (const viewMode of ['plain', 'pseudonymized'] as const) {
        const input = { ...base, form, viewMode }
        expect(speakerScopeNote({ ...input, dossiers: [] })).toBeNull()
        expect(speakerScopeNote({ ...input, dossiers: [anna] })).toBeNull()
        expect(speakerScopeNote({ ...input, speakerNames: {} })).toBeNull()
        expect(speakerScopeNote({ ...input, dossierId: 'cleo' })).toBeNull()
        expect(speakerScopeNote({ ...input, dossierId: null })).toBeNull()
      }
    }
  })
})

describe('speakerKeyFromLabel', () => {
  it('derives the key from a stored label', () => {
    expect(speakerKeyFromLabel('Person A')).toBe('A')
    expect(speakerKeyFromLabel('Person AB')).toBe('AB')
  })

  it('returns null for any other label', () => {
    for (const label of ['Moderation', 'Person', 'Person 1', 'Person a', 'Person A ', '']) {
      expect(speakerKeyFromLabel(label)).toBeNull()
    }
  })
})
