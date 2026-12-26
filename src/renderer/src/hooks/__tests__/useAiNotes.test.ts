import { renderHook, waitFor } from '@testing-library/react'
import { useAiNotes } from '../useAiNotes'
import { createMockApi, emitApiEvent } from '../../test/mockApi'

describe('useAiNotes', () => {
  it('lädt nach Änderungen an Sitzungen und Dossiers neu', async () => {
    const notes = vi.fn().mockResolvedValue([])
    window.api = createMockApi({ ai: { notes } })

    renderHook(() => useAiNotes({ sessionId: 's1' }))

    await waitFor(() => expect(notes).toHaveBeenCalledTimes(1))
    expect(notes).toHaveBeenCalledWith({ sessionId: 's1' })
    emitApiEvent(window.api, 'sessions.onChanged', {})
    await waitFor(() => expect(notes).toHaveBeenCalledTimes(2))
    emitApiEvent(window.api, 'dossiers.onChanged', {})
    await waitFor(() => expect(notes).toHaveBeenCalledTimes(3))
  })
})
