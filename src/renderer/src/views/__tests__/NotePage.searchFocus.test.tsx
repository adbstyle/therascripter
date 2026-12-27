import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import NotePage from '../NotePage'
import { documentRoute } from '../../components/search/searchOptions'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { makeNote } from '../../test/noteFixtures'
import { resetNoteDrafts } from '../../stores/noteDrafts'
import { doc, exactHit } from '../../components/search/__tests__/searchFixtures'
import type { SearchFocus } from '../../../../shared/types/Search'

// #265 AK 6: ein Suchtreffer öffnet die Notiz und zeigt die Stelle.

const TEXT = 'Überschrift\nDer Kletterkurs hilft.'
const FOCUS: SearchFocus = {
  kind: 'hit',
  paraFrom: 1,
  paraTo: 1,
  ranges: [{ p: 1, s: 4, e: 15 }],
  anchor: 'Kletterkurs'
}

beforeEach(() => {
  resetNoteDrafts()
  window.api = createMockApi({
    notes: { get: vi.fn().mockResolvedValue(makeNote({ text: TEXT })) }
  })
})

afterEach(() => {
  cleanup()
  resetNoteDrafts()
})

function renderPage(focus: SearchFocus, consumed = vi.fn()) {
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
  it('marks the passage and drops the mark on the first input', async () => {
    const consumed = renderPage(FOCUS)
    const field = await waitFor(() => {
      const found = screen.getByRole('textbox', { name: 'Text der Notiz' })
      expect(found.querySelector('.search-hit-term')).not.toBeNull()
      return found
    })
    expect(field.querySelector('.search-hit-term')).toHaveTextContent('Kletterkurs')
    expect(consumed).toHaveBeenCalled()
    const editor = (field as HTMLElement & { editor: Editor }).editor
    expect(editor.state.selection.empty).toBe(true)
    act(() => void editor.commands.insertContent('!'))
    expect(field.querySelector('.search-hit-term')).toBeNull()
  })

  it('says so when the passage no longer exists', async () => {
    renderPage({ ...FOCUS, anchor: 'Segelkurs', ranges: undefined, paraFrom: 5, paraTo: 5 })
    expect(
      await screen.findByText('Die gefundene Stelle gibt es in dieser Notiz nicht mehr.')
    ).toBeTruthy()
  })

  it('marks a title hit in the header', async () => {
    const consumed = renderPage({ kind: 'title' })
    await waitFor(() => expect(document.querySelector('[data-search-hit]')).not.toBeNull())
    expect(consumed).toHaveBeenCalled()
    expect(
      screen.queryByText('Die gefundene Stelle gibt es in dieser Notiz nicht mehr.')
    ).toBeNull()
  })

  it('builds the note route', () => {
    const hit = exactHit({ focus: FOCUS })
    expect(documentRoute(doc('n1', { type: 'note' }), hit)).toEqual({
      kind: 'note',
      noteId: 'n1',
      focus: FOCUS
    })
    expect(documentRoute(doc('n1', { type: 'note' }))).toEqual({ kind: 'note', noteId: 'n1' })
  })
})
