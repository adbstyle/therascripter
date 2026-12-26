import { memo, useCallback, useState } from 'react'
import { NotebookPen, Trash2 } from 'lucide-react'
import { useViewMode } from '../../viewMode/useViewMode'
import { startOfDay } from '../../hooks/useStartOfToday'
import { FULL_TIMESTAMP_FORMAT, formatCardTimestamp } from '../../utils/sessionDates'
import { DossierBadges } from '../dossier/DossierBadges'
import { DeleteNoteDialog } from './DeleteNoteDialog'
import { WordCounts } from '../session/SessionStatusBlock'
import type { NoteListItem } from '../../../../shared/types/Note'

interface NoteCardProps {
  note: NoteListItem
  variant: 'list' | 'timeline'
  /** Verlauf: das Dossier der Seite — erscheint nicht als «Auch in». */
  currentDossierId?: string
  onOpen: (noteId: string) => void
  /** Beginn des aktuellen Tags (ms), siehe SessionCard. */
  today?: number
  onSelectionOpenChange?: (noteId: string, open: boolean) => void
}

/** Notiz in «Transkriptionen» und im Verlauf eines Patientendossiers (#265 AK 2). */
export const NoteCard = memo(function NoteCard({
  note,
  variant,
  currentDossierId,
  onOpen,
  today,
  onSelectionOpenChange
}: NoteCardProps): React.JSX.Element {
  const [deleting, setDeleting] = useState(false)
  const noteId = note.id
  const plain = useViewMode() === 'plain'
  const heading = plain ? note.heading : note.headingPseudo
  const excerpt = plain ? note.excerpt : note.excerptPseudo
  const reportOpen = useCallback(
    (open: boolean) => onSelectionOpenChange?.(noteId, open),
    [noteId, onSelectionOpenChange]
  )

  const isList = variant === 'list'
  const timestamp = (className: string): React.JSX.Element => (
    <time
      className={className}
      dateTime={note.createdAt}
      title={FULL_TIMESTAMP_FORMAT.format(new Date(note.createdAt))}
    >
      {formatCardTimestamp(note.createdAt, today ?? startOfDay())}
    </time>
  )
  const deleteButton = (position: string): React.JSX.Element => (
    <button
      type="button"
      onClick={() => setDeleting(true)}
      aria-label="Notiz löschen"
      title="Löschen"
      className={`pointer-events-auto rounded p-1.5 text-text-tertiary opacity-0 transition-opacity hover:bg-error-bg hover:text-error-text focus-visible:opacity-100 group-hover:opacity-100 ${position}`}
    >
      <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
    </button>
  )

  return (
    <>
      <article
        className="group relative rounded-lg border border-border bg-surface-0 px-4 py-3 transition-colors hover:border-border-strong hover:shadow-sm has-[button:focus-visible]:border-primary"
        data-anchor-id={note.id}
        aria-label={`Notiz: ${heading}`}
      >
        <button
          type="button"
          onClick={() => onOpen(note.id)}
          aria-label={`${heading} öffnen`}
          className="absolute inset-0 z-0 rounded-lg focus:outline-none"
        />
        <div className="pointer-events-none relative z-[1] flex items-start gap-3">
          <NotebookPen
            className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary"
            strokeWidth={1.75}
            role="img"
            aria-label="Notiz"
          />
          {isList ? (
            // Wie SessionCard: Auszug unter dem Titel, Löschen anstelle der Uhrzeit
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">{heading}</p>
                {excerpt && (
                  <p className="mt-0.5 line-clamp-1 text-xs leading-snug text-text-secondary">
                    {excerpt}
                  </p>
                )}
              </div>
              <div className="relative shrink-0 has-[button:focus-visible]:[&>time]:opacity-0">
                {timestamp(
                  'block whitespace-nowrap text-xs text-text-tertiary transition-opacity group-hover:opacity-0'
                )}
                {deleteButton('absolute -right-1.5 -top-1.5 z-10')}
              </div>
            </>
          ) : (
            <>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="truncate text-sm font-medium text-text-primary">{heading}</p>
                  {timestamp('shrink-0 whitespace-nowrap text-xs text-text-secondary')}
                </div>
                {excerpt && (
                  <p className="line-clamp-2 text-xs leading-snug text-text-secondary">{excerpt}</p>
                )}
              </div>
              {deleteButton('-mr-1.5 -mt-1.5 shrink-0')}
            </>
          )}
        </div>
        {isList && (
          <div className="pointer-events-none relative z-[1] mt-1.5 flex min-w-0 items-center gap-2 pl-7">
            <WordCounts wordCount={note.wordCount} anonymizationCount={note.anonymizationCount} />
          </div>
        )}
        {/* Ohne z-index — die offene Auswahl soll über den folgenden Einträgen liegen */}
        <div
          className={`pointer-events-none relative pl-7 empty:hidden ${isList ? 'mt-2' : 'mt-1.5'}`}
        >
          <DossierBadges
            kind="note"
            sessionId={note.id}
            sessionLabel={heading}
            dossiers={note.dossiers}
            variant={variant}
            currentDossierId={currentDossierId}
            onOpenChange={reportOpen}
          />
        </div>
      </article>
      {deleting && (
        <DeleteNoteDialog
          noteId={note.id}
          dossiers={note.dossiers}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  )
})
