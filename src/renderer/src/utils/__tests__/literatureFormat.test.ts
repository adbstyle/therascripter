import { describe, it, expect } from 'vitest'
import { bylineOf, unitName, unitNameDative, workStatus } from '../literatureFormat'
import { makeWork } from '../../test/literatureFixtures'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

describe('literatureFormat', () => {
  it('names pages of a PDF and sections of an EPUB', () => {
    expect([unitName('pdf', 1), unitName('pdf', 2)]).toEqual(['Seite', 'Seiten'])
    expect([unitName('epub', 1), unitName('epub', 0)]).toEqual(['Abschnitt', 'Abschnitte'])
    expect([unitNameDative('epub', 1), unitNameDative('epub', 3)]).toEqual([
      'Abschnitt',
      'Abschnitten'
    ])
  })

  it('joins author and year, or shows the one that exists', () => {
    expect(bylineOf({ author: 'Muster', year: 2019 })).toBe('Muster · 2019')
    expect(bylineOf({ author: 'Muster', year: null })).toBe('Muster')
    expect(bylineOf({ author: '', year: 2019 })).toBe('2019')
    expect(bylineOf({ author: '', year: null })).toBe('')
  })

  const running = (phase: 'text' | 'ocr') =>
    ({ state: 'running', phase, done: 120, total: 500 }) as const
  const waiting = (waitingFor: 'recording' | 'processing' | 'queue' | 'tool') =>
    ({ state: 'waiting', waitingFor, done: 0, total: 0 }) as const

  it.each<[string, Partial<LiteratureListItem>, string, string]>([
    [
      'text',
      { processing: running('text') },
      'progress',
      'Text wird übernommen – 120 von 500 Seiten'
    ],
    ['ocr', { processing: running('ocr') }, 'progress', 'Text wird erkannt – 120 von 500 Seiten'],
    [
      'EPUB',
      { format: 'epub', processing: running('text') },
      'progress',
      'Text wird übernommen – 120 von 500 Abschnitten'
    ],
    [
      'before the first step',
      { processing: { state: 'running', phase: 'text', done: 0, total: 0 } },
      'progress',
      'Text wird übernommen'
    ],
    [
      'recording',
      { processing: waiting('recording') },
      'waiting',
      'Wartet, bis die Aufnahme beendet ist'
    ],
    [
      'sessions',
      { processing: waiting('processing') },
      'waiting',
      'Wartet, bis Sitzungen und PDF-Dokumente verarbeitet sind'
    ],
    ['queue', { processing: waiting('queue') }, 'waiting', 'Wartet auf andere Werke'],
    [
      'tool',
      { processing: waiting('tool') },
      'waiting',
      'Wartet: macOS blockiert die Texterkennung'
    ],
    [
      'partial',
      { readability: 'partial', partCount: 240, textlessCount: 10, failedCount: 2 },
      'warning',
      'Teilweise lesbar · 12 von 240 Seiten ohne Text'
    ],
    ['none', { readability: 'none' }, 'warning', 'Nicht lesbar · keine Seite enthält Text'],
    [
      'EPUB without text',
      { format: 'epub', readability: 'none' },
      'warning',
      'Nicht lesbar · kein Abschnitt enthält Text'
    ],
    [
      'failed',
      { processing: { state: 'failed', reason: 'file-missing' }, readability: null },
      'error',
      'Verarbeitung gescheitert: Die Originaldatei fehlt.'
    ],
    ['ready', { wordCount: 48210 }, 'ok', `${(48210).toLocaleString('de-CH')} Wörter`],
    ['one word', { wordCount: 1 }, 'ok', '1 Wort']
  ])('status: %s', (_name, overrides, tone, text) => {
    expect(workStatus(makeWork(overrides))).toMatchObject({ tone, text })
  })

  it('takes the counts of the progress push while a step runs, and only then', () => {
    const progress = { workId: 'w1', phase: 'text', done: 250, total: 500 } as const
    expect(workStatus(makeWork({ processing: running('text') }), progress).value).toBe(0.5)
    expect(workStatus(makeWork({ processing: waiting('recording') }), progress)).toEqual({
      tone: 'waiting',
      text: 'Wartet, bis die Aufnahme beendet ist'
    })
  })
})

it('says that a readable work is still being prepared for the search', () => {
  expect(workStatus(makeWork({ search: 'pending' })).text).toBe(
    `${(4200).toLocaleString('de-CH')} Wörter · wird für die Suche aufbereitet`
  )
})
