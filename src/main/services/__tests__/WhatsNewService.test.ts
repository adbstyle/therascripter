import { describe, expect, it, vi } from 'vitest'
import { dismissWhatsNew, readWhatsNewState, type WhatsNewRecord } from '../WhatsNewService'

vi.mock('../SettingsService', () => ({ getSettings: vi.fn() }))

function memoryStore() {
  let record: WhatsNewRecord | undefined
  return {
    get: () => record,
    set: (next: WhatsNewRecord) => {
      record = next
    }
  }
}

describe('WhatsNewService', () => {
  it('shows on every start until closed, and again after any version change', () => {
    const store = memoryStore()
    expect(readWhatsNewState('1.0.0', store).autoShow).toBe(true)
    expect(readWhatsNewState('1.0.0', store).autoShow).toBe(true)
    dismissWhatsNew('1.0.0', store)
    expect(readWhatsNewState('1.0.0', store).autoShow).toBe(false)
    expect(readWhatsNewState('1.1.0', store).autoShow).toBe(true)
    expect(readWhatsNewState('1.0.0', store).autoShow).toBe(true)
  })
})
