import type { Session, SessionStatus } from '../../../../shared/types'
import { STEP_LABELS_DE, PIPELINE_UI_STRINGS } from '../../../../shared/constants/pipelineWording'
import { useTaskProgress } from '../../hooks/useTaskProgress'
import { isToolBlockedMessage } from '../../../../shared/tool-blocked'

const STATUS_CONFIG: Record<SessionStatus, { label: string; color: string }> = {
  recording: { label: 'Aufnahme läuft', color: 'text-recording' },
  queued: { label: 'Wartet', color: 'text-text-secondary' },
  processing: { label: 'Verarbeitung', color: 'text-primary' },
  review: { label: 'Review', color: 'text-success' },
  error: { label: 'Fehler', color: 'text-error-text' }
}

export interface SessionStatusInfo {
  /** Statuszeile (Zustand, Warteposition, Schritt) und ihre Farbe. */
  label: string
  color: string
  /** Fertig, aber ohne Sprache. */
  isEmptySpeech: boolean
  errorMessage: string | null
  /** Hinweis nach dem ersten bzw. zweiten gescheiterten Versuch. */
  retryHint: string | null
  /** «Erneut versuchen» ist möglich. */
  canRetry: boolean
  /** Keine weiteren Versuche mehr. */
  exhausted: boolean
  /** Fortschritt des Schritts; `percent` null = zwischen zwei Schritten. */
  progress: { label: string; percent: number | null } | null
}

/**
 * Zustand einer Sitzung — eine Logik für Karte (Verlauf) und Zeile (Übersicht):
 * Schritt, Warteposition, Fortschritt, Fehlergrund und die Stufen von «Erneut
 * versuchen». Eine Blockade durch macOS (#168) zählt nicht als Versuch.
 */
export function useSessionStatus(session: Session): SessionStatusInfo {
  // Subscribe to progress events for both queued (to receive queue:positions)
  // and processing (to receive task:started / task:progress).
  const subscribed = session.status === 'processing' || session.status === 'queued'
  const { current, queuePosition } = useTaskProgress(
    subscribed ? session.id : null,
    session.plannedSteps
  )

  const config = STATUS_CONFIG[session.status]
  let { label, color } = config
  if (session.status === 'queued') {
    color = 'text-text-secondary'
    if (queuePosition != null) label = PIPELINE_UI_STRINGS.waiting(queuePosition)
  } else if (session.status === 'processing' && current) {
    const stepLabel = STEP_LABELS_DE[current.taskType]
    label = current.isTransitioning
      ? PIPELINE_UI_STRINGS.preparingNext
      : current.totalSteps > 0
        ? PIPELINE_UI_STRINGS.step(current.stepIndex, current.totalSteps, stepLabel)
        : stepLabel
  }

  const failed = session.status === 'error'
  // #168 — Verarbeitung an einem von macOS blockierten Werkzeug gescheitert
  const toolBlocked = isToolBlockedMessage(session.errorMessage)
  const retryHint =
    failed && !toolBlocked && session.retryCount === 1
      ? PIPELINE_UI_STRINGS.retryAfterFirstFailure
      : failed && !toolBlocked && session.retryCount === 2
        ? PIPELINE_UI_STRINGS.retryAfterSecondFailure
        : null

  let progress: SessionStatusInfo['progress'] = null
  if (session.status === 'processing' && current) {
    if (current.isTransitioning) {
      progress = { label: PIPELINE_UI_STRINGS.preparingNext, percent: null }
    } else {
      const percent = Math.round(current.progress * 100)
      const stepLabel = STEP_LABELS_DE[current.taskType]
      progress = {
        percent,
        label:
          current.totalSteps > 0
            ? `${PIPELINE_UI_STRINGS.step(current.stepIndex, current.totalSteps, stepLabel)}, ${percent} Prozent`
            : `${stepLabel}, ${percent} Prozent`
      }
    }
  }

  return {
    label,
    color,
    isEmptySpeech: session.status === 'review' && session.wordCount === 0,
    errorMessage: failed ? session.errorMessage : null,
    retryHint,
    canRetry: failed && (toolBlocked || session.retryCount < 3),
    exhausted: failed && !toolBlocked && session.retryCount >= 3,
    progress
  }
}
