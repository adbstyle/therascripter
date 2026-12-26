import { memo, useCallback, useState } from 'react'
import { StickyNote, Trash2 } from 'lucide-react'
import { useViewMode } from '../../viewMode/useViewMode'
import { startOfDay } from '../../hooks/useStartOfToday'
import { FULL_TIMESTAMP_FORMAT, formatCardTimestamp } from '../../utils/sessionDates'
import { DossierBadges } from '../dossier/DossierBadges'
import { DeleteNoteDialog } from './DeleteNoteDialog'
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
          <StickyNote
            className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary"
            strokeWidth={1.75}
            role="img"
            aria-label="Notiz"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-sm font-medium text-text-primary">{heading}</p>
              <time
                className="shrink-0 whitespace-nowrap text-xs text-text-secondary"
                dateTime={note.createdAt}
                title={FULL_TIMESTAMP_FORMAT.format(new Date(note.createdAt))}
              >
                {formatCardTimestamp(note.createdAt, today ?? startOfDay())}
              </time>
            </div>
            {excerpt && (
              <p className="line-clamp-2 text-xs leading-snug text-text-secondary">{excerpt}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDeleting(true)}
            aria-label="Notiz löschen"
            title="Löschen"
            className="pointer-events-auto -mr-1.5 -mt-1.5 shrink-0 rounded p-1.5 text-text-tertiary opacity-0 transition-opacity hover:bg-error-bg hover:text-error-text focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        {/* Ohne z-index — die offene Auswahl soll über den folgenden Einträgen liegen */}
        <div className="pointer-events-none relative mt-1.5 pl-7 empty:hidden">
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
