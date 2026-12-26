import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Trash2 } from 'lucide-react'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useNoteEditor } from '../hooks/useNoteEditor'
import { useToast } from '../hooks/useToast'
import { useViewMode } from '../viewMode/useViewMode'
import { useScrollRestoration } from '../navigation/useScrollRestoration'
import { isModalDialogOpen } from '../navigation/navigation'
import { FULL_TIMESTAMP_FORMAT } from '../utils/sessionDates'
import { noteHeadingAndExcerpt } from '../../../shared/utils/noteText'
import { PageContainer, PageHeader } from '../components/shell/PageHeader'
import { DossierBadges } from '../components/dossier/DossierBadges'
import { DeleteNoteDialog } from '../components/note/DeleteNoteDialog'
import { NoteTextarea } from '../components/note/NoteTextarea'
import { resolveNoteFocus, type NoteMark } from '../utils/noteFocus'
import type { SearchNoteFocus } from '../../../shared/types/Search'
import type { Note } from '../../../shared/types/Note'

interface NotePageProps {
  noteId: string
  /** Fundstelle der Suche, die gezeigt werden soll. */
  focus?: SearchNoteFocus
  /** Die Fundstelle ist gezeigt bzw. gemeldet; sie gilt nur einmal. */
  onFocusConsumed?: () => void
  /** Esc und nach dem Löschen. */
  onBack: () => void
  onOpenDossier: (dossierId: string) => void
}

const BUTTON =
  'flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface-0 px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const LINK =
  'text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/**
 * Seite einer Notiz (#265 AK 3–5/7): reiner Text mit Autosave. Platzhalter
 * bleiben in beiden Ansichten stehen (PC 1) — kein Auflösen, kein Markdown.
 */
export default function NotePage({
  noteId,
  focus,
  onFocusConsumed,
  onBack,
  onOpenDossier
}: NotePageProps): React.JSX.Element {
  const note = useLiveQuery<Note | null>(
    () => window.api.notes.get(noteId),
    [
      (cb) => window.api.notes.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    null
  )
  const draft = useNoteEditor(note.data)
  const toast = useToast()
  const viewMode = useViewMode()
  const [deleting, setDeleting] = useState(false)
  const [selectionOpen, setSelectionOpen] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const cursor = useRef(0)
  const focused = useRef(false)
  const [mark, setMark] = useState<NoteMark | null>(null)
  const [markMissing, setMarkMissing] = useState(false)
  const shownFocus = useRef<SearchNoteFocus>(undefined)

  useScrollRestoration(!note.loading)

  // Eine neue, leere Notiz: gleich schreiben können
  const ready = draft !== null
  useEffect(() => {
    if (!ready || focused.current) return
    focused.current = true
    if (textRef.current?.value === '') textRef.current.focus()
  }, [ready])

  const text = draft?.state.text
  useEffect(() => {
    // Jede Fundstelle einmal: eine spätere Eingabe holt die Markierung nicht zurück
    if (!focus || text === undefined || shownFocus.current === focus) return
    shownFocus.current = focus
    const found = resolveNoteFocus(text, focus)
    setMark(found)
    setMarkMissing(!found)
    onFocusConsumed?.()
  }, [focus, text, onFocusConsumed])

  // Von aussen übernommener Text: der Cursor bleibt, wo er war
  const externalSeq = draft?.state.externalSeq ?? 0
  useLayoutEffect(() => {
    if (externalSeq) setMark(null)
    const element = textRef.current
    if (!externalSeq || !element || document.activeElement !== element) return
    const at = Math.min(cursor.current, element.value.length)
    element.setSelectionRange(at, at)
  }, [externalSeq])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (deleting || selectionOpen || isModalDialogOpen()) return
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleting, selectionOpen, onBack])

  if (!note.data || !draft) {
    return (
      <PageContainer>
        {note.loading || note.data ? (
          <p className="text-sm text-text-tertiary">Wird geladen …</p>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-sm text-text-secondary">
              {note.error
                ? 'Diese Notiz konnte nicht geladen werden.'
                : 'Diese Notiz gibt es nicht mehr.'}
            </p>
            <button type="button" onClick={onBack} className={LINK}>
              Zurück
            </button>
          </div>
        )}
      </PageContainer>
    )
  }

  const { editor, state } = draft

  // Der Hinweis verschwindet mit dem Knopf: der Fokus geht zurück ins Textfeld
  function resolveConflict(choose: () => void): void {
    choose()
    textRef.current?.focus()
  }
  const { dossiers, createdAt } = note.data

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(state.text)
      toast.success('Text kopiert')
    } catch {
      toast.error('Kopieren fehlgeschlagen')
    }
  }

  const status = state.externalSeq
    ? 'Von einer KI-Anwendung geändert'
    : !state.touched
      ? ''
      : state.status === 'saving'
        ? 'Wird gespeichert …'
        : state.status === 'saved'
          ? 'Gespeichert'
          : 'Nicht gespeichert'

  return (
    <PageContainer>
      <PageHeader
        title="Notiz"
        actions={
          <>
            <button type="button" onClick={() => void copy()} className={BUTTON}>
              <Copy className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              Text kopieren
            </button>
            <button type="button" onClick={() => setDeleting(true)} className={BUTTON}>
              <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              Notiz löschen
            </button>
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-secondary">
          Erstellt am{' '}
          <time dateTime={createdAt}>{FULL_TIMESTAMP_FORMAT.format(new Date(createdAt))}</time>
        </p>
        <p role="status" className="text-xs text-text-tertiary">
          {status}
        </p>
      </div>
      <div className="pointer-events-none relative">
        <DossierBadges
          kind="note"
          sessionId={noteId}
          sessionLabel={noteHeadingAndExcerpt(state.text).heading}
          dossiers={dossiers}
          variant="editor"
          onOpenDossier={onOpenDossier}
          onOpenChange={setSelectionOpen}
        />
      </div>

      {state.conflict && (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-lg border border-border-strong bg-surface-1 px-4 py-3"
        >
          <p className="text-sm text-text-primary">
            Diese Notiz wurde inzwischen von einer KI-Anwendung geändert.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => resolveConflict(editor.keepMine)}
              className={BUTTON}
            >
              Meine Fassung behalten
            </button>
            <button
              type="button"
              onClick={() => resolveConflict(editor.takeTheirs)}
              className={BUTTON}
            >
              Geänderte Fassung übernehmen
            </button>
          </div>
        </div>
      )}
      {state.error && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-error-text">{state.error}</p>
          <button type="button" onClick={editor.retry} className={LINK}>
            Erneut versuchen
          </button>
        </div>
      )}

      {viewMode === 'plain' && (
        <p className="text-xs text-text-secondary">Platzhalter bleiben in Notizen stehen.</p>
      )}
      {markMissing && (
        <p role="status" className="text-xs text-text-secondary">
          Die gefundene Stelle gibt es in dieser Notiz nicht mehr.
        </p>
      )}
      <NoteTextarea
        ref={textRef}
        value={state.text}
        mark={mark}
        onChange={(e) => {
          cursor.current = e.target.selectionStart
          setMark(null)
          setMarkMissing(false)
          editor.change(e.target.value)
        }}
        onSelect={(e) => {
          cursor.current = e.currentTarget.selectionStart
        }}
        onBlur={() => void editor.flush()}
      />

      {deleting && (
        <DeleteNoteDialog
          noteId={noteId}
          dossiers={dossiers}
          onClose={() => setDeleting(false)}
          onDeleted={onBack}
        />
      )}
    </PageContainer>
  )
}
