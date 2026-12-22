import { describe, expect, it } from 'vitest'
import type { SpeakerView } from '../../types/Speakers'
import { resolveSpeakerName, speakerKeyFromLabel, speakerNamesOf } from '../speakerNames'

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
