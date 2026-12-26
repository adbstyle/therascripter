import { useCallback, useEffect, useState } from 'react'
import type { NotePseudonymizeState } from '../../../shared/types/Note'

export interface NotePseudonymization {
  state: NotePseudonymizeState
  start: () => void
  cancel: () => void
}

/** Lauf der Pseudonymisierung einer Notiz (#265). */
export function useNotePseudonymization(noteId: string): NotePseudonymization {
  const [state, setState] = useState<NotePseudonymizeState>({
    noteId,
    state: 'idle',
    progress: 0
  })

  useEffect(() => {
    let pushed = false
    let cancelled = false
    const unsubscribe = window.api.notes.onPseudonymizeState((next) => {
      if (next.noteId !== noteId) return
      pushed = true
      setState(next)
    })
    window.api.notes
      .getPseudonymizeState(noteId)
      .then((current) => {
        // Ein inzwischen gemeldeter Stand ist neuer
        if (!cancelled && !pushed) setState({ ...current, noteId })
      })
      .catch((err: unknown) => console.error('[Notiz] Stand nicht geladen:', err))
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [noteId])

  const failed = useCallback(
    (err: unknown) => {
      console.error('[Notiz] Pseudonymisierung nicht gestartet:', err)
      setState({ noteId, state: 'failed', progress: 0, reason: 'failed' })
    },
    [noteId]
  )
  const start = useCallback(() => {
    window.api.notes.pseudonymize(noteId).catch(failed)
  }, [noteId, failed])
  const cancel = useCallback(() => {
    window.api.notes.cancelPseudonymize(noteId).catch((err: unknown) => {
      console.error('[Notiz] Abbrechen fehlgeschlagen:', err)
    })
  }, [noteId])

  return { state, start, cancel }
}
