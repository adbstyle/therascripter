import { MAX_NOTE_CHARS } from '../../../shared/validation/note-schemas'
import { registerPendingEditsFlusher } from '../services/pendingEdits'
import type { Note, SaveNoteResult } from '../../../shared/types/Note'

/**
 * Entwürfe und Autosave der Notizen (#265). Pro Notiz gibt es EINEN Editor im
 * Speicher des Renderers; der lokale Text ist die Wahrheit:
 * - gespeichert wird `AUTOSAVE_DELAY_MS` nach der letzten Eingabe, beim
 *   Verlassen und beim Flush, strikt eine Anfrage zugleich;
 * - ein inzwischen von einer KI-Anwendung geänderter Text wird nur übernommen,
 *   wenn nichts Ungespeichertes da ist; sonst entscheidet der USER;
 * - beim Flush (Beenden, Zugriff einer KI-Anwendung) gewinnt die sichtbare
 *   Fassung des USERS;
 * - eine nie beschriebene Notiz verschwindet beim Verlassen.
 */

export const AUTOSAVE_DELAY_MS = 500

export const NOTE_TOO_LONG_ERROR =
  "Die Notiz ist zu lang (höchstens 20'000 Zeichen). Diese Änderung ist noch nicht gespeichert."
export const NOTE_SAVE_ERROR =
  'Die Notiz konnte nicht gespeichert werden. Ihre Eingabe bleibt erhalten.'
export const NOTE_GONE_ERROR =
  'Diese Notiz gibt es nicht mehr. Ihre Änderungen konnten nicht gespeichert werden.'

export type NoteSaveStatus = 'saved' | 'saving' | 'error'

export interface NoteEditorState {
  text: string
  status: NoteSaveStatus
  error: string | null
  /** Der gespeicherte Stand wurde inzwischen von einer KI-Anwendung geändert. */
  conflict: boolean
  /** Hat der USER in diesem Editor schon etwas geändert? (Statuszeile) */
  touched: boolean
  /** Zählt von aussen übernommene Texte; 0: keiner seit der letzten Eingabe. */
  externalSeq: number
}

export interface NoteEditor {
  readonly noteId: string
  getState: () => NoteEditorState
  subscribe: (listener: () => void) => () => void
  change: (text: string) => void
  /** Ausstehende Änderung sofort speichern. */
  flush: () => Promise<void>
  retry: () => void
  keepMine: () => void
  takeTheirs: () => void
  /** Frisch geladener Stand der Notiz. */
  adopt: (note: Note) => void
}

interface EditorInternals extends NoteEditor {
  refCount: number
  /** Vor dem Löschen: nichts mehr speichern. */
  suspend: () => void
  resume: () => void
  removable: () => boolean
  isEmpty: () => boolean
  dispose: () => void
}

function createEditor(note: Note): EditorInternals {
  const noteId = note.id
  let text = note.text
  let savedText = note.text
  let rev = note.rev
  let conflict: Note | null = null
  /** Neuerer Stand, der während eigener Änderungen ankam. */
  let pending: Note | null = null
  let error: string | null = null
  let gone = false
  let touched = false
  let force = false
  let suspended = false
  let disposed = false
  let externalSeq = 0
  let externalCount = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | null = null
  const listeners = new Set<() => void>()
  let snapshot: NoteEditorState

  function emit(): void {
    const busy = timer !== undefined || running !== null || text !== savedText
    snapshot = {
      text,
      status: error || conflict ? 'error' : busy ? 'saving' : 'saved',
      error,
      conflict: conflict !== null,
      touched,
      externalSeq
    }
    for (const listener of [...listeners]) listener()
  }

  function clearTimer(): void {
    clearTimeout(timer)
    timer = undefined
  }

  function take(fresh: Note): void {
    text = fresh.text
    savedText = fresh.text
    rev = fresh.rev
    error = null
    externalSeq = ++externalCount
  }

  function applyPending(): void {
    if (!pending || timer !== undefined || text !== savedText || conflict) return
    if (pending.rev > rev) take(pending)
    pending = null
  }

  async function save(): Promise<void> {
    while (!disposed && !suspended && !conflict && !gone && timer === undefined) {
      if (text === savedText) {
        error = null
        // «Meine Fassung» war schon gespeichert: die nächste Änderung wird wieder geprüft
        force = false
        return
      }
      // Ein längerer Bestand (wiederhergestellter Klartext) lässt sich kürzen
      if (text.length > MAX_NOTE_CHARS && text.length > savedText.length) {
        error = NOTE_TOO_LONG_ERROR
        return
      }
      const sent = text
      let result: SaveNoteResult
      try {
        result = await window.api.notes.save({
          id: noteId,
          text: sent,
          baseRev: rev,
          ...(force ? { force } : {})
        })
      } catch (err) {
        console.error('[noteDrafts] Speichern fehlgeschlagen:', err)
        error = NOTE_SAVE_ERROR
        return
      }
      if (result.ok) {
        savedText = sent
        rev = result.rev
        error = null
        force = false
        emit()
      } else if (result.reason === 'conflict') {
        conflict = result.note
        force = false
      } else if (result.reason === 'not-found') {
        gone = true
        error = NOTE_GONE_ERROR
      } else {
        error = NOTE_TOO_LONG_ERROR
        return
      }
    }
  }

  function run(): Promise<void> {
    if (running) return running
    running = save().finally(() => {
      running = null
      applyPending()
      emit()
    })
    emit()
    return running
  }

  async function flush(): Promise<void> {
    clearTimer()
    await run()
    // Eingabe, die genau beim Ende des vorigen Durchgangs kam
    if (text !== savedText && !error && !conflict && timer === undefined) await run()
  }

  const editor: EditorInternals = {
    noteId,
    refCount: 0,
    getState: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    change: (value) => {
      if (disposed) return
      text = value
      touched = true
      externalSeq = 0
      if (error && !gone) error = null
      clearTimer()
      timer = setTimeout(() => {
        timer = undefined
        void run()
      }, AUTOSAVE_DELAY_MS)
      emit()
    },
    flush,
    retry: () => {
      if (gone) return
      error = null
      void flush()
    },
    keepMine: () => {
      if (!conflict) return
      rev = conflict.rev
      savedText = conflict.text
      conflict = null
      force = true
      void flush()
      emit()
    },
    takeTheirs: () => {
      if (!conflict) return
      clearTimer()
      take(conflict)
      conflict = null
      pending = null
      emit()
    },
    adopt: (fresh) => {
      if (disposed || fresh.rev <= rev) return
      if (conflict) conflict = fresh
      else pending = fresh
      if (!running) applyPending()
      emit()
    },
    suspend: () => {
      suspended = true
      clearTimer()
    },
    resume: () => {
      suspended = false
      void run()
    },
    removable: () =>
      !running && timer === undefined && !conflict && (gone || (text === savedText && !error)),
    isEmpty: () => text === '' && !gone,
    dispose: () => {
      disposed = true
      clearTimer()
      listeners.clear()
    }
  }
  emit()
  return editor
}

const editors = new Map<string, EditorInternals>()

let integrated = false

function ensureIntegration(): void {
  if (integrated) return
  integrated = true
  registerPendingEditsFlusher(flushAllNoteDrafts)
  window.api?.notes?.onChanged(({ deletedIds }) => {
    for (const id of deletedIds) discardNoteDraft(id)
  })
}

/** Editor einer Notiz holen (und belegen). Ein vorhandener Entwurf bleibt die Wahrheit. */
export function acquireNoteEditor(note: Note): NoteEditor {
  ensureIntegration()
  let editor = editors.get(note.id)
  if (editor) editor.adopt(note)
  else {
    editor = createEditor(note)
    editors.set(note.id, editor)
  }
  editor.refCount++
  return editor
}

/**
 * Seite verlassen: speichern; was gespeichert ist, verschwindet aus dem
 * Speicher. Verzögert, damit der doppelte Mount im StrictMode eine leere Notiz
 * nicht löscht.
 */
export function releaseNoteEditor(editor: NoteEditor): void {
  const internal = editors.get(editor.noteId)
  if (!internal || internal !== editor) return
  internal.refCount = Math.max(0, internal.refCount - 1)
  setTimeout(() => {
    if (internal.refCount > 0) return
    const stillThere = (): boolean => editors.get(internal.noteId) === internal
    void internal.flush().then(() => {
      if (!stillThere() || internal.refCount > 0 || !internal.removable()) return
      const empty = internal.isEmpty()
      discardNoteDraft(internal.noteId)
      if (empty) {
        window.api.notes.discardIfEmpty(internal.noteId).catch((err: unknown) => {
          console.error('[noteDrafts] Leere Notiz nicht entfernt:', err)
        })
      }
    })
  }, 0)
}

export function suspendNoteDraft(noteId: string): void {
  editors.get(noteId)?.suspend()
}

export function resumeNoteDraft(noteId: string): void {
  editors.get(noteId)?.resume()
}

export function discardNoteDraft(noteId: string): void {
  editors.get(noteId)?.dispose()
  editors.delete(noteId)
}

/** Alle Entwürfe speichern; bei einem Konflikt gewinnt die sichtbare Fassung. */
export async function flushAllNoteDrafts(): Promise<void> {
  for (const editor of [...editors.values()]) {
    if (editor.getState().conflict) editor.keepMine()
    await editor.flush()
    // Der Konflikt kann erst durch dieses Speichern bekannt werden
    if (editor.getState().conflict) {
      editor.keepMine()
      await editor.flush()
    }
  }
}

/** Nur für Tests. */
export function resetNoteDrafts(): void {
  for (const editor of editors.values()) editor.dispose()
  editors.clear()
  integrated = false
}
