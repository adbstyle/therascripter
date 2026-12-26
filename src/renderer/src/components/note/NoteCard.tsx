import { memo, useCallback, useState } from 'react'
import { useViewMode } from '../../viewMode/useViewMode'
import { startOfDay } from '../../hooks/useStartOfToday'
import { formatCardTimestamp, formatDatedTimestamp } from '../../utils/sessionDates'
import { DossierBadges } from '../dossier/DossierBadges'
import { DeleteNoteDialog } from './DeleteNoteDialog'
import { WordCounts } from '../session/SessionStatusBlock'
import { ENTRY_INDENT, EntryCard } from '../entry/EntryCard'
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

  const format = variant === 'list' ? formatCardTimestamp : formatDatedTimestamp

  return (
    <>
      <EntryCard
        kind="note"
        kindLabel="Notiz"
        title={heading}
        createdAt={note.createdAt}
        timeText={format(note.createdAt, today ?? startOfDay())}
        onOpen={() => onOpen(note.id)}
        onDelete={() => setDeleting(true)}
        deleteLabel="Notiz löschen"
        text={excerpt}
        status={
          <div className={`pointer-events-none relative z-[1] mt-1.5 flex min-w-0 ${ENTRY_INDENT}`}>
            <WordCounts wordCount={note.wordCount} anonymizationCount={note.anonymizationCount} />
          </div>
        }
        dossiers={
          <DossierBadges
            kind="note"
            sessionId={note.id}
            sessionLabel={heading}
            dossiers={note.dossiers}
            variant={variant}
            currentDossierId={currentDossierId}
            onOpenChange={reportOpen}
          />
        }
        data-anchor-id={note.id}
      />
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
