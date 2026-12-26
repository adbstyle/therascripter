import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import NotePage from '../NotePage'
import { documentRoute } from '../../components/search/searchOptions'
import { resolveNoteFocus } from '../../utils/noteFocus'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { resetNoteDrafts } from '../../stores/noteDrafts'
import { doc, exactHit } from '../../components/search/__tests__/searchFixtures'
import type { SearchNoteFocus } from '../../../../shared/types/Search'

// #265 AK 6: ein Suchtreffer öffnet die Notiz und zeigt die Stelle.

const TEXT = 'Überschrift\nDer Kletterkurs hilft.'
const FOCUS: SearchNoteFocus = { kind: 'noteHit', start: 16, end: 27, anchor: 'Kletterkurs' }

beforeEach(() => {
  resetNoteDrafts()
  window.api = createMockApi({
    notes: {
      get: vi.fn().mockResolvedValue({
        id: 'n1',
        text: TEXT,
        rev: 1,
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
        dossiers: []
      })
    }
  })
})

afterEach(() => {
  cleanup()
  resetNoteDrafts()
})

function renderPage(focus: SearchNoteFocus, consumed = vi.fn()) {
  renderWithProviders(
    <NotePage
      noteId="n1"
      focus={focus}
      onFocusConsumed={consumed}
      onBack={vi.fn()}
      onOpenDossier={vi.fn()}
    />
  )
  return consumed
}

describe('NotePage – search hit', () => {
  it('marks the passage with the cursor before it and drops the mark on the first input', async () => {
    const consumed = renderPage(FOCUS)
    const layer = await screen.findByTestId('note-highlight')
    expect(layer.querySelector('mark')).toHaveTextContent('Kletterkurs')
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text der Notiz' })
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([16, 16])
    expect(consumed).toHaveBeenCalled()
    fireEvent.change(field, { target: { value: `${TEXT}!` } })
    expect(screen.queryByTestId('note-highlight')).toBeNull()
  })

  it('says so when the passage no longer exists', async () => {
    renderPage({ ...FOCUS, anchor: 'Segelkurs' })
    expect(
      await screen.findByText('Die gefundene Stelle gibt es in dieser Notiz nicht mehr.')
    ).toBeTruthy()
    expect(screen.queryByTestId('note-highlight')).toBeNull()
  })

  it('finds a moved passage by its anchor and builds the note route', () => {
    expect(resolveNoteFocus(`neu\n${TEXT}`, FOCUS)).toEqual({ start: 20, end: 31 })
    const hit = exactHit({ focus: FOCUS })
    expect(documentRoute(doc('n1', { type: 'note' }), hit)).toEqual({
      kind: 'note',
      noteId: 'n1',
      focus: FOCUS
    })
    expect(documentRoute(doc('n1', { type: 'note' }))).toEqual({ kind: 'note', noteId: 'n1' })
  })
})
