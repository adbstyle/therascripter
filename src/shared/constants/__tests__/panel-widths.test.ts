import { describe, expect, it } from 'vitest'
import {
  normalizePanelWidth,
  PANEL_WIDTH_SANITY_MAX,
  PANEL_WIDTHS,
  type PanelLimits,
  type ResizablePanel
} from '../panel-widths'

describe.each(Object.keys(PANEL_WIDTHS) as ResizablePanel[])('normalizePanelWidth %s', (panel) => {
  const { min, default: fallback, max = PANEL_WIDTH_SANITY_MAX }: PanelLimits = PANEL_WIDTHS[panel]

  it('returns the default for anything that is not a finite number', () => {
    for (const value of [undefined, null, '300', NaN, Infinity, {}]) {
      expect(normalizePanelWidth(panel, value)).toBe(fallback)
    }
  })

  it('rounds and clamps', () => {
    expect(normalizePanelWidth(panel, min - 100)).toBe(min)
    expect(normalizePanelWidth(panel, max + 100)).toBe(max)
    expect(normalizePanelWidth(panel, min + 10.6)).toBe(min + 11)
  })

  it('keeps the default within the limits', () => {
    expect(normalizePanelWidth(panel, fallback)).toBe(fallback)
  })
})
