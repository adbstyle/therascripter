import { Fragment } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import ReviewEditor from '../ReviewEditor'
import { ToastProvider } from '../../contexts/ToastContext'
import { NavigationProvider } from '../../navigation/NavigationContext'
import { makeWork } from '../../test/literatureFixtures'
import { _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'
import type { EntityMap, ReviewData, ViewMode } from '../../../../shared/types'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'

/**
 * Issue #246 — die Sitzung als Markdown-Datei in die Zwischenablage, aus dem
 * echten Editor; nur die IPC-Oberfläche ist gemockt.
 */

const ENTITY_MAP: EntityMap = {
  'person-1': { original: 'Ruth Gerber', placeholder: '[PERSON 1]', type: 'PERSON', source: 'ner' },
  'ort-1': { original: 'Bern', placeholder: '[ORT 1]', type: 'ORT', source: 'ner' }
}

function chip(entityId: string, type: 'PERSON' | 'ORT', number: number, original: string) {
  return {
    type: 'placeholderChip' as const,
    attrs: { entityId, type, number, source: 'ner' as const, original }
  }
}

const DOCUMENT: TipTapDocument = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'speakerLabel', attrs: { speaker: 'A', label: 'Person A' } },
        { type: 'text', text: ' Hallo ' },
        chip('person-1', 'PERSON', 1, 'Ruth Gerber'),
        { type: 'text', text: ' aus ' },
        chip('ort-1', 'ORT', 1, 'Bern'),
        { type: 'text', text: ' und ' },
        chip('person-2', 'PERSON', 2, ''),
        { type: 'text', text: '.' }
      ]
    }
  ]
}

function reviewData(): ReviewData {
  return {
    document: structuredClone(DOCUMENT),
    entityMap: structuredClone(ENTITY_MAP),
    sessionType: 'audio',
    sessionTitle: 'Gespräch mit [PERSON 1]',
    titleSnapshot: { '[PERSON 1]': 'Ruth Gerber' },
    processedWithModels: null,
    reviewAt: null,
    audioStats: null,
    createdAt: '2026-11-10T09:00:00.000Z',
    documentDate: null
  }
}

let api: ReturnType<typeof makeApi>

function makeApi(initial: ViewMode) {
  return {
    viewMode: { initial, set: vi.fn().mockResolvedValue(undefined) },
    settings: { get: vi.fn().mockResolvedValue(false), set: vi.fn().mockResolvedValue(undefined) },
    review: {
      load: vi.fn().mockImplementation(async () => reviewData()),
      save: vi.fn().mockResolvedValue(undefined),
      exportClipboard: vi.fn().mockResolvedValue(undefined),
      exportMarkdownFile: vi.fn().mockResolvedValue(undefined)
    },
    summary: {
      get: vi.fn().mockResolvedValue({
        title: 'Gespräch mit [PERSON 1]',
        text: '[PERSON 1] aus [ORT 1] erzählt.',
        modelId: 'gemma',
        summarizedAt: null,
        titleSnapshot: { '[PERSON 1]': 'Ruth Gerber' },
        textSnapshot: { '[PERSON 1]': 'Ruth Gerber', '[ORT 1]': 'Bern' }
      }),
      updateTitle: vi.fn().mockResolvedValue(null),
      updateText: vi.fn().mockResolvedValue(null),
      missingReason: vi.fn().mockResolvedValue(null),
      regenerate: vi.fn().mockResolvedValue(true),
      onChanged: vi.fn(() => () => {})
    },
    tasks: { onCompleted: vi.fn(() => () => {}) },
    blocklist: { add: vi.fn(), delete: vi.fn() },
    literature: {
      listForSession: vi.fn().mockResolvedValue([]),
      onChanged: vi.fn(() => () => {})
    },
    dossiers: {
      list: vi.fn().mockResolvedValue([]),
      listForSession: vi.fn().mockResolvedValue([
        {
          id: 'd1',
          firstName: 'Ruth',
          lastName: 'Gerber',
          publicId: 'M8PQ-6RST',
          birthDate: '1984-03-09'
        }
      ]),
      get: vi.fn().mockResolvedValue({
        id: 'd1',
        firstName: 'Ruth',
        lastName: 'Gerber',
        publicId: 'M8PQ-6RST',
        birthDate: '1984-03-09',
        diagnoses: 'F41.1',
        medication: 'Sertralin 50 mg',
        note: 'Hausarzt-Zuweisung',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z'
      }),
      onChanged: vi.fn(() => () => {})
    },
    speakers: {
      view: vi.fn().mockResolvedValue({ dossierId: null, dossierCount: 0, speakers: {} })
    },
    sessions: {
      onChanged: vi.fn(() => () => {}),
      delete: vi.fn(),
      list: vi.fn().mockResolvedValue([
        {
          id: 's1',
          title: 'Gespräch mit [PERSON 1]',
          type: 'audio',
          status: 'review',
          audioPath: null,
          pdfPath: null,
          summary: null
        }
      ])
    }
  }
}

async function openEditor(
  initial: ViewMode,
  change?: (mock: ReturnType<typeof makeApi>) => void,
  Wrapper: React.ComponentType<{ children: React.ReactNode }> = Fragment
) {
  api = makeApi(initial)
  change?.(api)
  window.api = api as unknown as typeof window.api
  _resetViewModeStoreForTests()
  const utils = render(
    <ToastProvider>
      <Wrapper>
        <ReviewEditor sessionId="s1" onBack={() => {}} />
      </Wrapper>
    </ToastProvider>
  )
  await screen.findByText(/erzählt\./)
  return utils
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  vi.useRealTimers()
  _resetViewModeStoreForTests()
})

async function exported(name: string): Promise<{ fileName: string; markdown: string }> {
  fireEvent.click(screen.getByRole('button', { name }))
  await waitFor(() => expect(api.review.exportMarkdownFile).toHaveBeenCalledTimes(1))
  const [sessionId, fileName, markdown] = api.review.exportMarkdownFile.mock.calls[0]
  expect(sessionId).toBe('s1')
  return { fileName, markdown }
}

describe('ReviewEditor — Sitzung als Markdown-Datei (#246)', () => {
  it('pseudonymisiert: Platzhalter, nur Diagnosen und Medikation, kein Text in die Zwischenablage', async () => {
    await openEditor('pseudonymized')
    const { fileName, markdown } = await exported('Pseudonymisiert als Datei kopieren')

    expect(fileName).toMatch(/^Sitzung 10\.11\.2026 \d\d\.\d\d\.md$/)
    expect(markdown).toMatch(/^# Sitzung vom 10\.11\.2026\n\nAnsicht: pseudonymisiert\n/)
    expect(markdown).not.toContain('Gespräch mit')
    expect(markdown).toContain('**Diagnosen:**\nF41.1')
    expect(markdown).toContain('**Medikation:**\nSertralin 50 mg')
    expect(markdown).toContain('## Zusammenfassung\n\n[PERSON 1] aus [ORT 1] erzählt.')
    expect(markdown).toContain('[Person A]: Hallo [PERSON 1] aus [ORT 1] und [PERSON 2].')
    for (const secret of ['Ruth', 'Gerber', 'M8PQ-6RST', '1984', 'Hausarzt', 'Bern']) {
      expect(markdown).not.toContain(secret)
    }
    expect(api.review.exportClipboard).not.toHaveBeenCalled()
    expect(await screen.findByText('Datei in Zwischenablage kopiert')).toBeInTheDocument()
  })

  it('ist mit und ohne verknüpfte Literatur dieselbe Datei (#279 OOS 5)', async () => {
    const first = await openEditor('plain')
    const without = await exported('Klartext als Datei kopieren')
    first.unmount()

    const listForSession = vi.fn().mockResolvedValue([makeWork({ title: 'Verknüpftes Werk' })])
    // Die Zeile eines Werks braucht die Navigation der App
    await openEditor(
      'plain',
      (mock) => {
        mock.literature.listForSession = listForSession
        Object.assign(mock, {
          nav: { onCommand: vi.fn(() => () => {}) },
          notes: { onChanged: vi.fn(() => () => {}) }
        })
      },
      NavigationProvider
    )
    await waitFor(() => expect(listForSession).toHaveBeenCalled())
    const withLink = await exported('Klartext als Datei kopieren')

    expect(withLink.markdown).toBe(without.markdown)
  })

  it('Klartext: aufgelöster Text, alle Stammdaten, kein Titel', async () => {
    await openEditor('plain')
    const { fileName, markdown } = await exported('Klartext als Datei kopieren')

    expect(fileName).toMatch(/^Sitzung 10\.11\.2026 \d\d\.\d\d\.md$/)
    expect(markdown).toMatch(/^# Sitzung vom 10\.11\.2026\n\nAnsicht: Klartext\n/)
    expect(markdown).not.toContain('Gespräch mit')
    expect(markdown).toContain('## Patientendossier: Ruth Gerber')
    expect(markdown).toContain('**Geburtsdatum:**\n09.03.1984')
    expect(markdown).toContain('**Notiz:**\nHausarzt-Zuweisung')
    expect(markdown).toContain('Ruth Gerber aus Bern erzählt.')
    expect(markdown).toContain('[Person A]: Hallo Ruth Gerber aus Bern und [PERSON 2].')
  })

  it.each([
    ['plain', 'Klartext kopieren', 'Klartext als Datei kopieren', true],
    ['pseudonymized', 'Pseudonymisiert kopieren', 'Pseudonymisiert als Datei kopieren', false]
  ] as const)(
    '%s: beide Kopier-Knöpfe nur als Symbol, in Klartext mit Warnfarbe',
    async (mode, textName, fileName, warning) => {
      await openEditor(mode)
      for (const name of [textName, fileName]) {
        const button = screen.getByRole('button', { name })
        expect(button.textContent).toBe('')
        expect(button.className.includes('bg-warning-bg')).toBe(warning)
      }
    }
  )

  it('meldet einen Fehlschlag', async () => {
    await openEditor('pseudonymized')
    api.review.exportMarkdownFile.mockRejectedValueOnce(new Error('disk full'))
    fireEvent.click(screen.getByRole('button', { name: 'Pseudonymisiert als Datei kopieren' }))
    expect(await screen.findByText('Kopieren fehlgeschlagen')).toBeInTheDocument()
  })
})
