import { useEffect, useRef, useState } from 'react'
import { Sparkles, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '../ConfirmDialog'
import { useAiNotes } from '../../hooks/useAiNotes'
import { useToast } from '../../hooks/useToast'
import { FULL_TIMESTAMP_FORMAT } from '../../utils/sessionDates'
import type { AiNote, AiNoteTarget } from '../../../../shared/types/AiNote'

const createdLabel = (note: AiNote): string =>
  FULL_TIMESTAMP_FORMAT.format(new Date(note.createdAt))

interface AiNotesProps {
  target: AiNoteTarget
  className?: string
  /** Fokusziel, wenn mit der letzten Notiz der ganze Abschnitt verschwindet. */
  onEmptied?: () => void
}

/**
 * KI-Notizen eines Eintrags oder Patientendossiers (#265): nur lesen und
 * löschen. Der Text ist nicht vertrauenswürdig und erscheint immer wie
 * gespeichert, auch in der Klartext-Ansicht: kein Markdown, keine Links,
 * keine aufgelösten Platzhalter.
 */
export function AiNotes({ target, className, onEmptied }: AiNotesProps): React.JSX.Element | null {
  const toast = useToast()
  const notes = useAiNotes(target)
  const [deleting, setDeleting] = useState<AiNote | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  /** Doppelklick bzw. doppeltes Enter: nur einmal löschen. */
  const busyRef = useRef(false)
  /** Gerade gelöschte Notiz, deren Fokus noch zu setzen ist. */
  const [deletedId, setDeletedId] = useState<string | null>(null)

  // Als Effekt: erst nach dem Rendern steht fest, ob der Abschnitt noch da ist
  useEffect(() => {
    if (deletedId === null) return
    setDeletedId(null)
    // Der Knopf der gelöschten Notiz nimmt den Fokus mit
    const active = document.activeElement
    if (active !== document.body && active?.getAttribute('data-note') !== deletedId) return
    if (headingRef.current) headingRef.current.focus()
    else onEmptied?.()
  }, [deletedId, onEmptied])

  async function remove(note: AiNote): Promise<void> {
    setDeleting(null)
    if (busyRef.current) return
    busyRef.current = true
    let deleted = false
    try {
      await window.api.ai.deleteNote(note.id)
      deleted = true
      toast.success('KI-Notiz gelöscht')
    } catch {
      toast.error('Die KI-Notiz konnte nicht gelöscht werden. Bitte versuchen Sie es erneut.')
    }
    await notes.refresh()
    busyRef.current = false
    if (deleted) setDeletedId(note.id)
  }

  if (notes.data.length === 0 && !notes.error) return null

  return (
    <section aria-label="KI-Notizen" className={className}>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="flex items-center gap-2 text-sm font-semibold text-text-primary focus:outline-none"
      >
        <Sparkles className="h-4 w-4" strokeWidth={2} aria-hidden />
        KI-Notizen
      </h2>
      <p className="mt-1 text-xs text-text-tertiary">
        Von einer KI-Anwendung geschrieben. Bitte prüfen Sie den Inhalt. Platzhalter bleiben auch in
        der Klartext-Ansicht stehen.
      </p>
      {Boolean(notes.error) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-text-secondary">
            Die KI-Notizen konnten nicht geladen werden.
          </p>
          <button
            type="button"
            onClick={() => void notes.refresh()}
            className="text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Erneut versuchen
          </button>
        </div>
      )}
      <ul className="mt-2 grid grid-cols-1 gap-2">
        {notes.data.map((note) => (
          <li key={note.id} className="flex items-start gap-1">
            <details className="min-w-0 flex-1 rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-sm font-medium text-text-primary">
                KI-Notiz vom {createdLabel(note)}
                <span
                  aria-hidden
                  className="mt-0.5 block truncate text-xs font-normal text-text-tertiary"
                >
                  {note.text.slice(0, 200)}
                </span>
              </summary>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm text-text-secondary">
                {note.text}
              </p>
            </details>
            <button
              type="button"
              aria-label={`KI-Notiz vom ${createdLabel(note)} löschen`}
              data-note={note.id}
              onClick={() => setDeleting(note)}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {deleting && (
        <ConfirmDialog
          title="KI-Notiz löschen?"
          message={
            `Die Notiz vom ${createdLabel(deleting)} wird endgültig gelöscht.` +
            (deleting.links > 1
              ? ` Sie ist mit insgesamt ${deleting.links} Einträgen und Patientendossiers verknüpft und verschwindet überall.`
              : '')
          }
          confirmLabel="Notiz löschen"
          destructive
          onConfirm={() => void remove(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </section>
  )
}
