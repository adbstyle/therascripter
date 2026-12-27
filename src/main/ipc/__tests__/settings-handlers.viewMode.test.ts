import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  nativeTheme: { themeSource: 'system' }
}))

import { readPanelWidths, readSidebarOpen, readViewMode, writeViewMode } from '../settings-handlers'
import { PANEL_WIDTH_SANITY_MAX, PANEL_WIDTHS } from '../../../shared/constants/panel-widths'

describe('view mode settings (#203)', () => {
  it('returns the saved view', () => {
    expect(readViewMode(() => 'plain')).toBe('plain')
    expect(readViewMode(() => 'pseudonymized')).toBe('pseudonymized')
  })

  it('falls back to pseudonymized when nothing or something unknown is saved (AK 11)', () => {
    expect(readViewMode(() => undefined)).toBe('pseudonymized')
    expect(readViewMode(() => 'klartext')).toBe('pseudonymized')
    expect(readViewMode(() => 42)).toBe('pseudonymized')
  })

  it('falls back to pseudonymized when the store cannot be read (AK 11)', () => {
    expect(
      readViewMode(() => {
        throw new Error('settings.json korrupt')
      })
    ).toBe('pseudonymized')
  })

  it('persists only a known view', () => {
    const set = vi.fn()
    writeViewMode({ mode: 'plain' }, set)
    expect(set).toHaveBeenCalledWith('plain')
    expect(() => writeViewMode({ mode: 'alles' }, set)).toThrow()
    expect(() => writeViewMode({}, set)).toThrow()
    expect(set).toHaveBeenCalledTimes(1)
  })
})

describe('sidebar state (Epic #192)', () => {
  it('returns the saved state', () => {
    expect(readSidebarOpen(() => false)).toBe(false)
    expect(readSidebarOpen(() => true)).toBe(true)
  })

  it('falls back to shown when nothing, something odd or nothing readable is saved', () => {
    expect(readSidebarOpen(() => undefined)).toBe(true)
    expect(readSidebarOpen(() => 'nein')).toBe(true)
    expect(
      readSidebarOpen(() => {
        throw new Error('settings.json korrupt')
      })
    ).toBe(true)
  })
})

describe('panel widths', () => {
  const { sidebar, sidePanel } = PANEL_WIDTHS

  it('returns the saved widths, clamped to the limits', () => {
    expect(readPanelWidths((p) => (p === 'sidebar' ? sidebar.min + 1 : 1e6))).toEqual({
      sidebar: sidebar.min + 1,
      sidePanel: PANEL_WIDTH_SANITY_MAX
    })
  })

  it('falls back to the default for each unreadable value on its own', () => {
    expect(
      readPanelWidths((p) => {
        if (p === 'sidebar') throw new Error('settings.json korrupt')
        return sidePanel.min
      })
    ).toEqual({ sidebar: sidebar.default, sidePanel: sidePanel.min })
  })
})
