import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SummaryPanel } from '../SummaryPanel'

type TaskCompletedHandler = (data: { sessionId: string; taskType: string }) => void

// Zuletzt registrierter task:completed-Listener — Tests feuern das Event
// darüber (Review-Ungating: Summary lädt nach, wenn die Hintergrund-
// Summarization abschließt).
let taskCompletedHandler: TaskCompletedHandler | null = null

let summaryChangedHandler: ((sessionId: string) => void) | null = null

const makeApi = (
  over: {
    get?: ReturnType<typeof vi.fn>
    updateText?: ReturnType<typeof vi.fn>
    missingReason?: ReturnType<typeof vi.fn>
    regenerate?: ReturnType<typeof vi.fn>
  } = {}
): {
  summary: {
    get: ReturnType<typeof vi.fn>
    updateText: ReturnType<typeof vi.fn>
    updateTitle: ReturnType<typeof vi.fn>
    missingReason: ReturnType<typeof vi.fn>
    regenerate: ReturnType<typeof vi.fn>
    onChanged: ReturnType<typeof vi.fn>
  }
  tasks: { onCompleted: ReturnType<typeof vi.fn> }
} => ({
  summary: {
    get: over.get ?? vi.fn().mockResolvedValue(null),
    updateText: over.updateText ?? vi.fn().mockResolvedValue(undefined),
    updateTitle: vi.fn().mockResolvedValue(undefined),
    missingReason: over.missingReason ?? vi.fn().mockResolvedValue(null),
    regenerate: over.regenerate ?? vi.fn().mockResolvedValue(true),
    onChanged: vi.fn((cb: (sessionId: string) => void) => {
      summaryChangedHandler = cb
      return () => {
        summaryChangedHandler = null
      }
    })
  },
  tasks: {
    onCompleted: vi.fn((cb: TaskCompletedHandler) => {
      taskCompletedHandler = cb
      return () => {
        taskCompletedHandler = null
      }
    })
  }
})

beforeEach(() => {
  ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi()
})

describe('SummaryPanel', () => {
  it('renders null when there is no summary', async () => {
    const { container } = render(<SummaryPanel sessionId="abc" />)
    await waitFor(() => {
      expect(window.api.summary.get).toHaveBeenCalledWith('abc')
    })
    expect(container.firstChild).toBeNull()
  })

  it('renders the summary text when present', async () => {
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi({
      get: vi.fn().mockResolvedValue({
        title: 'Kurztitel',
        text: 'Eine Zusammenfassung.',
        modelId: 'gemma-4-e2b-summarization',
        summarizedAt: '2026-04-24T10:00:00Z'
      })
    })
    render(<SummaryPanel sessionId="abc" />)
    await waitFor(() => expect(screen.getByText('Eine Zusammenfassung.')).toBeDefined())
  })

  it('persists an edit via summary:updateText on blur', async () => {
    const updateText = vi.fn().mockResolvedValue(undefined)
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi({
      get: vi.fn().mockResolvedValue({
        title: null,
        text: 'Alter Text.',
        modelId: null,
        summarizedAt: null
      }),
      updateText
    })
    render(<SummaryPanel sessionId="abc" />)
    const para = await screen.findByText('Alter Text.')
    para.textContent = 'Neuer Text.'
    fireEvent.blur(para)
    await waitFor(() => {
      expect(updateText).toHaveBeenCalledWith('abc', 'Neuer Text.')
    })
  })

  it('does not persist on Escape (reverts to original)', async () => {
    const updateText = vi.fn().mockResolvedValue(undefined)
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi({
      get: vi.fn().mockResolvedValue({
        title: null,
        text: 'Original.',
        modelId: null,
        summarizedAt: null
      }),
      updateText
    })
    render(<SummaryPanel sessionId="abc" />)
    const para = await screen.findByText('Original.')
    para.textContent = 'Draft.'
    fireEvent.keyDown(para, { key: 'Escape' })
    expect(updateText).not.toHaveBeenCalled()
  })

  it('refetches when the background summarization completes (Review-Ungating)', async () => {
    // Editor kann offen sein, bevor die Summary existiert — beim
    // task:completed der Summarization muss der Panel-Inhalt nachladen.
    const get = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
      title: 'Titel',
      text: 'Späte Zusammenfassung.',
      modelId: 'gemma-4-e2b-summarization',
      summarizedAt: '2026-04-24T10:00:00Z'
    })
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi({ get })
    const { container } = render(<SummaryPanel sessionId="abc" />)
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    expect(container.firstChild).toBeNull()

    taskCompletedHandler?.({ sessionId: 'abc', taskType: 'summarization' })
    await screen.findByText('Späte Zusammenfassung.')
  })

  it('ignores task:completed events for other sessions and task types', async () => {
    const get = vi.fn().mockResolvedValue(null)
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = makeApi({ get })
    render(<SummaryPanel sessionId="abc" />)
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))

    taskCompletedHandler?.({ sessionId: 'other', taskType: 'summarization' })
    taskCompletedHandler?.({ sessionId: 'abc', taskType: 'anonymization' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(get).toHaveBeenCalledTimes(1)
  })
})

describe('SummaryPanel — blockiertes Werkzeug (#168)', () => {
  it('erklärt die fehlende Zusammenfassung und holt sie auf Klick nach', async () => {
    const api = makeApi({ missingReason: vi.fn().mockResolvedValue('tool-blocked') })
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = api
    render(<SummaryPanel sessionId="abc" />)
    expect(await screen.findByText(/macOS ein Werkzeug von Therascript blockiert/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Zusammenfassung erstellen' }))
    expect(api.summary.regenerate).toHaveBeenCalledWith('abc')
    expect(await screen.findByText(/wird erstellt/)).toBeTruthy()
  })

  it('zeigt den Hinweis wieder, wenn der neue Versuch erneut scheitert', async () => {
    const missingReason = vi.fn().mockResolvedValue('tool-blocked')
    const api = makeApi({ missingReason })
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = api
    render(<SummaryPanel sessionId="abc" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Zusammenfassung erstellen' }))
    await screen.findByText(/wird erstellt/)
    summaryChangedHandler?.('abc')
    expect(await screen.findByRole('button', { name: 'Zusammenfassung erstellen' })).toBeTruthy()
  })
})

describe('SummaryPanel — Änderung von aussen (#263)', () => {
  const record = (text: string): unknown => ({ title: 'T', text, textSnapshot: null })

  async function open(): Promise<{
    api: ReturnType<typeof makeApi>
    paragraph: () => HTMLElement
    change: (text: string) => Promise<void>
  }> {
    let stored = 'Alt.'
    const api = makeApi({ get: vi.fn().mockImplementation(async () => record(stored)) })
    ;(globalThis as unknown as { window: { api: unknown } }).window.api = api
    render(<SummaryPanel sessionId="abc" />)
    await screen.findByText('Alt.')
    return {
      api,
      paragraph: () => document.querySelector('p[contenteditable]') as HTMLElement,
      change: async (text) => {
        stored = text
        await act(async () => summaryChangedHandler?.('abc'))
      }
    }
  }

  it('mit Fokus ohne Entwurf: nachführen, Verlassen schreibt nichts', async () => {
    const { api, paragraph, change } = await open()
    act(() => paragraph().focus())
    await change('Neu.')
    expect(paragraph().textContent).toBe('Neu.')
    act(() => paragraph().blur())
    expect(api.summary.updateText).not.toHaveBeenCalled()
  })

  it('ein Entwurf bleibt und gewinnt', async () => {
    const { api, paragraph, change } = await open()
    act(() => paragraph().focus())
    paragraph().textContent = 'Entwurf.'
    await change('Neu.')
    expect(paragraph().textContent).toBe('Entwurf.')
    await act(async () => paragraph().blur())
    expect(api.summary.updateText).toHaveBeenCalledWith('abc', 'Entwurf.')
  })

  it('mit Esc verworfener Entwurf: die fremde Fassung erscheint', async () => {
    const { api, paragraph, change } = await open()
    act(() => paragraph().focus())
    paragraph().textContent = 'Entwurf.'
    await change('Neu.')
    await act(async () => {
      fireEvent.keyDown(paragraph(), { key: 'Escape' })
    })
    await waitFor(() => expect(paragraph().textContent).toBe('Neu.'))
    expect(api.summary.updateText).not.toHaveBeenCalled()
  })
})
