import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import ReviewEditor from '../ReviewEditor'
import { ToastProvider } from '../../contexts/ToastContext'
import { _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import type { ReviewData } from '../../../../shared/types'
import type { IpcApi } from '../../../../shared/types/IpcApi'

/** #263 PC 2 — eine KI-Anwendung ändert den offenen Eintrag. */

function reviewData(text: string, title = 'Titel'): ReviewData {
  return {
    document: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
    },
    entityMap: {},
    sessionType: 'audio',
    sessionTitle: title,
    titleSnapshot: null,
    processedWithModels: null,
    reviewAt: null,
    audioStats: null,
    createdAt: '2026-11-10T09:00:00.000Z',
    documentDate: null
  }
}

let api: IpcApi
let stored: ReviewData

const editorOf = (): Editor =>
  (document.querySelector('.ProseMirror') as HTMLElement & { editor: Editor }).editor
const type = (value: string): void => {
  act(() => {
    editorOf().commands.insertContentAt(1, value)
  })
}
const emit = async (id = 's1'): Promise<void> => {
  await act(async () => emitApiEvent(api, 'summary.onChanged', id))
}
async function advance(ms: number): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      vi.advanceTimersByTime(ms)
    })
  }
}

async function open(load?: () => Promise<ReviewData>): Promise<void> {
  api = createMockApi({
    review: {
      load: vi.fn(load ?? (async () => stored)),
      save: vi.fn().mockResolvedValue(undefined)
    }
  })
  window.api = api
  render(
    <ToastProvider>
      <ReviewEditor sessionId="s1" onBack={() => {}} />
    </ToastProvider>
  )
}

beforeEach(() => {
  stored = reviewData('Ein Hauss.')
  _resetViewModeStoreForTests()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  vi.useRealTimers()
  _resetViewModeStoreForTests()
})

describe('Review-Editor: Änderung von aussen', () => {
  it('zeigt Text und Titel, ohne zu speichern', async () => {
    await open()
    await screen.findByText('Ein Hauss.')
    stored = reviewData('Ein Haus.', 'Neuer Titel')
    await emit()
    expect(await screen.findByText('Ein Haus.')).toBeTruthy()
    expect(screen.getByText('Neuer Titel')).toBeTruthy()
    await advance(2500)
    expect(api.review.save).not.toHaveBeenCalled()
    expect(screen.queryByText(/Gespeichert/)).toBeNull()
  })

  it('andere Sitzung: nichts lädt', async () => {
    await open()
    await screen.findByText('Ein Hauss.')
    await emit('s2')
    expect(api.review.load).toHaveBeenCalledTimes(1)
  })

  it('Ungespeichertes bleibt und wird gespeichert', async () => {
    await open()
    await screen.findByText('Ein Hauss.')
    type('Neu. ')
    stored = reviewData('Ein Haus.')
    await emit()
    await advance(2500)
    expect(editorOf().getText()).toBe('Neu. Ein Hauss.')
    expect(api.review.save).toHaveBeenCalledTimes(1)
  })

  it('Rückgängig nimmt nur eigene Eingaben zurück', async () => {
    await open()
    await screen.findByText('Ein Hauss.')
    type('Neu. ')
    await advance(2500)
    stored = reviewData('Neu. Ein Haus.')
    await emit()
    expect(editorOf().getText()).toBe('Neu. Ein Haus.')
    act(() => {
      editorOf().commands.undo()
      editorOf().commands.undo()
    })
    expect(editorOf().getText()).toBe('Ein Haus.')
  })

  it('ein Ereignis während des ersten Ladens gilt danach', async () => {
    let finish: (data: ReviewData) => void = () => {}
    let calls = 0
    await open(() =>
      calls++ === 0 ? new Promise((resolve) => (finish = resolve)) : Promise.resolve(stored)
    )
    stored = reviewData('Ein Haus.')
    await emit()
    await act(async () => finish(reviewData('Ein Hauss.')))
    expect(await screen.findByText('Ein Haus.')).toBeTruthy()
  })

  it('während des Nachladens Getipptes bleibt', async () => {
    let finish: (data: ReviewData) => void = () => {}
    let calls = 0
    await open(() =>
      calls++ === 0 ? Promise.resolve(stored) : new Promise((resolve) => (finish = resolve))
    )
    await screen.findByText('Ein Hauss.')
    await emit()
    type('Neu. ')
    await act(async () => finish(reviewData('Ein Haus.')))
    expect(editorOf().getText()).toBe('Neu. Ein Hauss.')
  })
})
