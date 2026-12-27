import { describe, it, expect } from 'vitest'
import { deriveModelStatus, MODEL_STATUS_SUFFIX, orderModels } from '../modelStatus'

describe('deriveModelStatus', () => {
  it.each([
    [true, true, 'active'],
    [false, true, 'installed'],
    [false, false, 'missing'],
    // Der Reconciler behebt das beim Start; bei laufender App bleibt es sichtbar
    [true, false, 'inconsistent']
  ] as const)('aktiv %s, installiert %s → %s', (isActive, isInstalled, status) => {
    expect(deriveModelStatus({ isActive, isInstalled })).toBe(status)
  })

  it('«background» nur, solange die App das Modell gerade lädt', () => {
    const bg = { isActive: false, isInstalled: false, backgroundDownload: true }
    const of = (status: string): string => deriveModelStatus({ ...bg, backgroundState: { status } })
    expect(of('downloading')).toBe('background')
    expect(deriveModelStatus(bg)).toBe('background-pending')
    expect(of('waiting')).toBe('background-pending')
    expect(of('failed')).toBe('background-failed')
    expect(of('retry-scheduled')).toBe('background-failed')
    expect(deriveModelStatus({ ...bg, isInstalled: true })).toBe('installed')
  })

  it('nennt den Selbstheilungs-Hinweis ausgeschrieben und aktive Modelle ohne Zusatz', () => {
    expect(MODEL_STATUS_SUFFIX.inconsistent).toBe('Aktiv, aber fehlt — wird repariert')
    expect(MODEL_STATUS_SUFFIX.active).toBeUndefined()
    expect(MODEL_STATUS_SUFFIX.installed).toBeUndefined()
  })
})

describe('orderModels', () => {
  it('Pflichtmodell zuerst, sonst Katalogreihenfolge, ohne die Eingabe zu ändern', () => {
    const input = [
      { id: 'a', isRequired: false },
      { id: 'b', isRequired: false },
      { id: 'c', isRequired: true }
    ]
    expect(orderModels(input).map((m) => m.id)).toEqual(['c', 'a', 'b'])
    expect(input.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  })
})
