import { describe, it, expect, vi } from 'vitest'
import {
  handleSummaryGet,
  handleSummaryUpdateTitle,
  handleSummaryUpdateText,
  handleSummaryMissingReason,
  handleSummaryRegenerate
} from '../summary-handlers'

const makeDeps = (
  over: {
    getSummary?: ReturnType<typeof vi.fn>
    updateTitle?: ReturnType<typeof vi.fn>
    updateSummaryText?: ReturnType<typeof vi.fn>
  } = {}
) => ({
  sessionService: {
    getSummary: over.getSummary ?? vi.fn().mockReturnValue(null),
    updateTitle: over.updateTitle ?? vi.fn(),
    updateSummaryText: over.updateSummaryText ?? vi.fn()
  },
  summaries: {
    missingReason: vi.fn().mockReturnValue('tool-blocked'),
    regenerate: vi.fn().mockReturnValue(true)
  }
})

describe('summary:get', () => {
  it('rejects empty sessionId', () => {
    expect(() => handleSummaryGet({ sessionId: '' }, makeDeps())).toThrow()
  })

  it('returns the cached SummaryRecord when present', () => {
    const record = {
      title: 'Kurztitel',
      text: 'Cached.',
      modelId: 'gemma-4-e2b-summarization',
      summarizedAt: '2026-04-24T10:00:00Z'
    }
    const deps = makeDeps({ getSummary: vi.fn().mockReturnValue(record) })
    expect(handleSummaryGet({ sessionId: 'abc' }, deps)).toBe(record)
  })

  it('returns null when no summary', () => {
    expect(handleSummaryGet({ sessionId: 'abc' }, makeDeps())).toBeNull()
  })
})

describe('summary:updateTitle', () => {
  it('rejects empty sessionId', () => {
    expect(() => handleSummaryUpdateTitle({ sessionId: '', title: 'x' }, makeDeps())).toThrow()
  })

  it('rejects title exceeding the stored limit', () => {
    const long = 'x'.repeat(1_001)
    expect(() => handleSummaryUpdateTitle({ sessionId: 'abc', title: long }, makeDeps())).toThrow()
  })

  it('delegates to SessionService.updateTitle', () => {
    const deps = makeDeps()
    handleSummaryUpdateTitle({ sessionId: 'abc', title: 'Neuer Titel' }, deps)
    expect(deps.sessionService.updateTitle).toHaveBeenCalledWith('abc', 'Neuer Titel')
  })

  it('accepts empty title (resets to date-fallback in view layer)', () => {
    const deps = makeDeps()
    handleSummaryUpdateTitle({ sessionId: 'abc', title: '' }, deps)
    expect(deps.sessionService.updateTitle).toHaveBeenCalledWith('abc', '')
  })
})

describe('summary:updateText', () => {
  it('delegates to SessionService.updateSummaryText', () => {
    const deps = makeDeps()
    handleSummaryUpdateText({ sessionId: 'abc', text: 'Editierte Zusammenfassung.' }, deps)
    expect(deps.sessionService.updateSummaryText).toHaveBeenCalledWith(
      'abc',
      'Editierte Zusammenfassung.'
    )
  })

  it('rejects text exceeding the stored limit', () => {
    const long = 'x'.repeat(20_001)
    expect(() => handleSummaryUpdateText({ sessionId: 'abc', text: long }, makeDeps())).toThrow()
  })
})

describe('summary:missingReason / summary:regenerate (#168)', () => {
  it('reicht die Sitzung durch und prüft die Eingabe', () => {
    const deps = makeDeps()
    expect(handleSummaryMissingReason({ sessionId: 's1' }, deps)).toBe('tool-blocked')
    expect(handleSummaryRegenerate({ sessionId: 's1' }, deps)).toBe(true)
    expect(deps.summaries.regenerate).toHaveBeenCalledWith('s1')
    expect(() => handleSummaryRegenerate({ sessionId: '' }, deps)).toThrow()
  })
})

describe('#203 — edits resolve with the updated record (new token snapshot)', () => {
  const record = {
    title: '[PERSON 1]',
    text: 'Mit [PERSON 1].',
    modelId: null,
    summarizedAt: null,
    titleSnapshot: { '[PERSON 1]': 'Ruth Gerber' },
    textSnapshot: { '[PERSON 1]': 'Ruth Gerber' }
  }

  it('summary:updateTitle returns the record read after the update', () => {
    const order: string[] = []
    const deps = makeDeps({
      updateTitle: vi.fn(() => order.push('update')),
      getSummary: vi.fn(() => (order.push('get'), record))
    })
    expect(handleSummaryUpdateTitle({ sessionId: 'abc', title: '[PERSON 1]' }, deps)).toBe(record)
    expect(order).toEqual(['update', 'get'])
  })

  it('summary:updateText returns the record read after the update', () => {
    const deps = makeDeps({ getSummary: vi.fn().mockReturnValue(record) })
    expect(handleSummaryUpdateText({ sessionId: 'abc', text: 'Mit [PERSON 1].' }, deps)).toBe(
      record
    )
    expect(deps.sessionService.updateSummaryText).toHaveBeenCalledWith('abc', 'Mit [PERSON 1].')
  })
})
