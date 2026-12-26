import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  acquireNoteEditor,
  releaseNoteEditor,
  type NoteEditor,
  type NoteEditorState
} from '../stores/noteDrafts'
import type { Note } from '../../../shared/types/Note'

const noSubscription = (): (() => void) => () => {}

/** Editor der geladenen Notiz; `null`, solange sie fehlt. */
export function useNoteEditor(
  note: Note | null
): { editor: NoteEditor; state: NoteEditorState } | null {
  const [editor, setEditor] = useState<NoteEditor | null>(null)
  const noteRef = useRef(note)
  noteRef.current = note
  const id = note?.id

  useEffect(() => {
    if (!id || !noteRef.current) return
    const acquired = acquireNoteEditor(noteRef.current)
    setEditor(acquired)
    return () => {
      releaseNoteEditor(acquired)
      setEditor(null)
    }
  }, [id])

  useEffect(() => {
    if (note && editor?.noteId === note.id) editor.adopt(note)
  }, [editor, note])

  const state = useSyncExternalStore(editor?.subscribe ?? noSubscription, () =>
    editor ? editor.getState() : null
  )
  return editor && state ? { editor, state } : null
}
