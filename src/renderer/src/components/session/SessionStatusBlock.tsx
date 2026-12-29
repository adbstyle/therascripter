import { Info } from 'lucide-react'
import type { Session } from '../../../../shared/types'
import { PIPELINE_UI_STRINGS } from '../../../../shared/constants/pipelineWording'
import { useSessionStatus } from './useSessionStatus'
import { ProgressBar } from './ProgressBar'
import { wordFacts } from '../../utils/wordFacts'

interface SessionStatusBlockProps {
  session: Session
  onRetry?: (sessionId: string) => void
  retryDisabled?: boolean
}

/** `wordFacts` als eine Zeile der Karte. */
export function WordCounts({
  wordCount,
  anonymizationCount
}: {
  wordCount: number
  anonymizationCount: number
}): React.JSX.Element {
  return (
    <span className="text-xs text-text-tertiary">
      {wordFacts(wordCount, anonymizationCount).join(' · ')}
    </span>
  )
}

/**
 * Zustand einer Sitzung auf ihrer Karte im Verlauf eines Patientendossiers
 * (#205 AK 12): Statuszeile (Wörter und Pseudonymisierungen, Warteposition,
 * Verarbeitungsschritt, Fehler), leere Aufnahme, Fehlermeldung mit «Erneut
 * versuchen» und Fortschrittsbalken. Die Logik liegt in `useSessionStatus`.
 *
 * Die Karten legen eine unsichtbare Klickfläche über die ganze Karte; der
 * Block ist deshalb `pointer-events-none`, nur «Erneut versuchen» nimmt
 * Klicks an.
 */
export function SessionStatusBlock({
  session,
  onRetry,
  retryDisabled
}: SessionStatusBlockProps): React.JSX.Element {
  const status = useSessionStatus(session)

  return (
    <>
      <div className="pointer-events-none relative z-[1] mt-1.5 flex min-w-0 items-center gap-2">
        {status.isEmptySpeech ? (
          <>
            <Info
              className="h-3.5 w-3.5 text-text-secondary"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="text-xs text-text-secondary">
              {PIPELINE_UI_STRINGS.emptySpeechHeadline}
            </span>
          </>
        ) : session.status === 'review' ? (
          session.wordCount != null && (
            <WordCounts
              wordCount={session.wordCount}
              anonymizationCount={session.anonymizationCount ?? 0}
            />
          )
        ) : (
          <span
            className={`text-xs ${status.color}`}
            aria-live={session.status === 'queued' ? 'polite' : undefined}
          >
            {status.label}
          </span>
        )}
      </div>

      {status.isEmptySpeech && (
        <p
          className="pointer-events-none relative z-[1] mt-1 line-clamp-2 text-xs text-text-tertiary"
          role="alert"
        >
          {PIPELINE_UI_STRINGS.emptySpeechBody}
        </p>
      )}

      {status.errorMessage && (
        <p className="pointer-events-none relative z-[1] mt-1 line-clamp-3 text-xs text-text-tertiary">
          {status.errorMessage}
        </p>
      )}
      {status.retryHint && (
        <p className="pointer-events-none relative z-[1] mt-1 text-xs text-text-tertiary">
          {status.retryHint}
        </p>
      )}
      {status.canRetry && onRetry && (
        <button
          className="pointer-events-auto relative z-10 mt-1.5 text-xs text-primary hover:text-primary-hover disabled:cursor-not-allowed disabled:text-text-secondary"
          onClick={() => onRetry(session.id)}
          disabled={retryDisabled}
          title={retryDisabled ? 'Ein anderer Eintrag wird gerade verarbeitet' : undefined}
        >
          {PIPELINE_UI_STRINGS.retryButton}
        </button>
      )}
      {status.exhausted && (
        <p
          className="pointer-events-none relative z-[1] mt-1.5 text-xs text-text-tertiary"
          role="alert"
        >
          {PIPELINE_UI_STRINGS.retryExhausted}
        </p>
      )}

      {status.progress && (
        <div className="pointer-events-none relative z-[1] mt-2">
          <ProgressBar {...status.progress} />
        </div>
      )}
    </>
  )
}
