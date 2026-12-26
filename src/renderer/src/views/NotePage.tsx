import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, ShieldCheck, Trash2 } from 'lucide-react'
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
import { NoteEditorField, type NoteEditorHandle } from '../components/note/NoteEditorField'
import { NotePseudonymizationStatus } from '../components/note/NotePseudonymizationStatus'
import { useNotePseudonymization } from '../hooks/useNotePseudonymization'
import { noteDocChips, noteDocText } from '../../../shared/utils/noteDocument'
import type { SessionFocus } from '../navigation/routes'
import type { Note } from '../../../shared/types/Note'

interface NotePageProps {
  noteId: string
  /** Fundstelle der Suche, die gezeigt werden soll. */
  focus?: SessionFocus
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
 * Seite einer Notiz (#265 AK 3–5/7–9): reiner Text mit Autosave und, von Hand
 * angestossen, Platzhaltern wie in einem Dokument (PC 1).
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
  const fieldRef = useRef<NoteEditorHandle>(null)
  const startRef = useRef<HTMLButtonElement>(null)
  const wasBusy = useRef(false)
  const pseudonymization = useNotePseudonymization(noteId)

  useScrollRestoration(!note.loading)

  const busy =
    pseudonymization.state.state === 'waiting' || pseudonymization.state.state === 'running'

  // «Abbrechen» verschwindet mit dem Lauf: der Fokus geht nicht verloren
  useLayoutEffect(() => {
    if (wasBusy.current && !busy && document.activeElement === document.body) {
      startRef.current?.focus()
    }
    wasBusy.current = busy
  }, [busy])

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

  // Der Hinweis verschwindet mit dem Knopf: der Fokus geht zurück in den Text
  function resolveConflict(choose: () => void): void {
    choose()
    fieldRef.current?.focus()
  }
  const { dossiers, createdAt, unchecked } = note.data
  const plain = viewMode === 'plain'
  const hasChips = noteDocChips(state.document).length > 0
  const shownText = plain ? state.text : noteDocText(state.document, 'token')
  const copyLabel = plain
    ? 'Klartext kopieren'
    : hasChips && !unchecked
      ? 'Pseudonymisiert kopieren'
      : 'Text kopieren'
  /** Start und Abbrechen: der Fokus bleibt auf dem Knopf. */
  function withFocus(action: () => void): void {
    action()
    startRef.current?.focus()
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(shownText)
      toast.success('Text kopiert')
    } catch {
      toast.error('Kopieren fehlgeschlagen')
    }
  }

  const status = state.externalText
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
            <button
              ref={startRef}
              type="button"
              onClick={() => {
                if (!busy) withFocus(pseudonymization.start)
              }}
              disabled={state.text.trim() === ''}
              // Während des Laufs nicht `disabled`: der Fokus bliebe nicht
              aria-disabled={busy || undefined}
              className={`${BUTTON} disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            >
              <ShieldCheck className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              {hasChips ? 'Erneut pseudonymisieren' : 'Pseudonymisieren'}
            </button>
            <button type="button" onClick={() => void copy()} className={BUTTON}>
              <Copy className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              {copyLabel}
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
          sessionLabel={noteHeadingAndExcerpt(shownText).heading}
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

      {dossiers.length > 0 && unchecked && state.text.trim() !== '' && (
        <p className="text-xs text-text-secondary">
          Die KI-Anwendung sieht diese Notiz erst, wenn Sie sie pseudonymisiert haben.
        </p>
      )}
      <NotePseudonymizationStatus
        state={pseudonymization.state}
        outdated={hasChips && unchecked && !busy}
        // Das Ergebnis gilt nur, solange die Notiz noch so ist
        current={!unchecked && pseudonymization.state.count === noteDocChips(state.document).length}
        onCancel={() => withFocus(pseudonymization.cancel)}
        onRetry={() => withFocus(pseudonymization.start)}
      />
      <NoteEditorField
        key={noteId}
        ref={fieldRef}
        draft={editor}
        state={state}
        focus={focus}
        onFocusConsumed={onFocusConsumed}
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
