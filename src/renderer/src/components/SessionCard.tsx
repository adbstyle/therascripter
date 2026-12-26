import { memo, useCallback } from 'react'
import type { Session } from '../../../shared/types'
import type { DossierRef } from '../../../shared/types/Dossier'
import { useViewMode } from '../viewMode/useViewMode'
import { sessionSummaryIn, sessionTitleIn } from '../viewMode/sessionText'
import { startOfDay } from '../hooks/useStartOfToday'
import { formatCardTimestamp, formatDatedTimestamp } from '../utils/sessionDates'
import { SessionStatusBlock } from './session/SessionStatusBlock'
import { DossierBadges } from './dossier/DossierBadges'
import { DocumentDateButton } from './session/DocumentDateButton'
import { ENTRY_INDENT, EntryCard } from './entry/EntryCard'

// Callbacks bekommen die Session bzw. ihre ID, damit Liste und Verlauf stabile
// Handler statt Closures pro Karte durchreichen können — sonst griffe memo nie.
interface SessionCardProps {
  /**
   * Mit `dossiers` (Liste und Verlauf, #205) zeigt die Karte die Plaketten der
   * Patientendossiers.
   */
  session: Session & { dossiers?: DossierRef[] }
  /** `timeline`: Zeit immer mit Tag, nur die anderen Dossiers als «Auch in». */
  variant?: 'list' | 'timeline'
  /** Verlauf: das Dossier der Seite — erscheint nicht als «Auch in». */
  currentDossierId?: string
  onDelete: (session: Session) => void
  onClick?: (sessionId: string) => void
  onRetry?: (sessionId: string) => void
  retryDisabled?: boolean
  /** Beginn des aktuellen Tags (ms) — wechselt um Mitternacht und rendert
   *  die memoisierte Karte dann neu ("Gestern"). Default: jetzt berechnet. */
  today?: number
  /** Meldet, ob die Auswahl der Dossiers dieses Eintrags offen ist. */
  onSelectionOpenChange?: (sessionId: string, open: boolean) => void
}

/** Aufnahme bzw. PDF-Dokument in der Liste und im Verlauf (`EntryCard`). */
export const SessionCard = memo(function SessionCard({
  session,
  variant = 'list',
  currentDossierId,
  onDelete,
  onClick,
  onRetry,
  retryDisabled,
  today,
  onSelectionOpenChange
}: SessionCardProps): React.JSX.Element {
  const sessionId = session.id
  const reportOpen = useCallback(
    (open: boolean) => onSelectionOpenChange?.(sessionId, open),
    [sessionId, onSelectionOpenChange]
  )
  const viewMode = useViewMode()
  const title = sessionTitleIn(session, viewMode)
  const displayTitle = title.trim().length > 0 ? title : 'Unbenannte Transkription'
  const format = variant === 'list' ? formatCardTimestamp : formatDatedTimestamp
  const audioLabel = variant === 'list' ? 'Sprachaufnahme' : 'Sitzung'

  return (
    <EntryCard
      kind={session.type}
      kindLabel={session.type === 'audio' ? audioLabel : 'PDF-Dokument'}
      title={displayTitle}
      createdAt={session.createdAt}
      timeText={format(session.createdAt, today ?? startOfDay())}
      onOpen={onClick ? () => onClick(session.id) : undefined}
      // Kein Löschen für eine laufende Aufnahme — normalerweise rendert die
      // Liste dafür die RecordingSessionCard, aber im kurzen Fenster zwischen
      // Session-Erstellung (main) und isRecording=true (renderer) kann diese
      // Karte den 'recording'-Status zeigen.
      onDelete={session.status !== 'recording' ? () => onDelete(session) : undefined}
      deleteLabel="Transkription löschen"
      text={sessionSummaryIn(session, viewMode)?.trim()}
      status={
        <div className={ENTRY_INDENT}>
          <SessionStatusBlock session={session} onRetry={onRetry} retryDisabled={retryDisabled} />
        </div>
      }
      dossiers={
        session.dossiers !== undefined && (
          <DossierBadges
            sessionId={session.id}
            sessionLabel={displayTitle}
            dossiers={session.dossiers}
            variant={variant}
            currentDossierId={currentDossierId}
            onOpenChange={reportOpen}
          />
        )
      }
      footerEnd={
        session.type === 'pdf' && (
          <DocumentDateButton session={session} sessionLabel={displayTitle} />
        )
      }
      data-session-id={session.id}
    />
  )
})
