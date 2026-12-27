import type { LucideIcon } from 'lucide-react'
import { AlertTriangle, Check, CircleAlert, Clock, Loader2 } from 'lucide-react'
import { useToast } from '../../hooks/useToast'
import { useWorkProgress } from '../../hooks/useLiteratureProgress'
import { workStatus, type WorkStatus as Status } from '../../utils/literatureFormat'
import { ENTRY_INDENT } from '../entry/EntryCard'
import { PIPELINE_UI_STRINGS } from '../../../../shared/constants/pipelineWording'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

const TONES: Record<Status['tone'], { icon: LucideIcon; color: string }> = {
  progress: { icon: Loader2, color: 'text-primary' },
  waiting: { icon: Clock, color: 'text-text-secondary' },
  warning: { icon: AlertTriangle, color: 'text-text-secondary' },
  error: { icon: CircleAlert, color: 'text-error-text' },
  ok: { icon: Check, color: 'text-text-tertiary' }
}

/**
 * Stand eines Werks (#278 AK 5/6): immer Symbol und Text, beim Verarbeiten
 * mit Balken, nach einem Fehlschlag mit «Erneut versuchen». Liest den
 * Fortschritt selbst, damit ein Push nur diese Zeile neu rendert.
 */
export function WorkStatus({
  item,
  className = ENTRY_INDENT
}: {
  item: LiteratureListItem
  /** Ausserhalb einer Karte ohne deren Einzug. */
  className?: string
}): React.JSX.Element {
  const toast = useToast()
  const status = workStatus(item, useWorkProgress(item.id))
  const { icon: Icon, color } = TONES[status.tone]
  const percent = status.value === undefined ? undefined : Math.round(status.value * 100)

  const retry = async (): Promise<void> => {
    try {
      await window.api.literature.retry(item.id)
    } catch (error) {
      console.error('[Fachliteratur] Erneuter Versuch fehlgeschlagen:', error)
      toast.error('Die Verarbeitung konnte nicht neu gestartet werden.')
    }
  }

  return (
    <div className={`pointer-events-none relative z-[1] mt-1.5 ${className}`}>
      <p className={`flex min-w-0 items-start gap-1.5 text-xs ${color}`}>
        <Icon className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0">{status.text}</span>
      </p>
      {percent !== undefined && (
        <div
          className="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface-2"
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${status.text}, ${percent} Prozent`}
        >
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
      {status.tone === 'error' && (
        <button
          type="button"
          onClick={() => void retry()}
          className="pointer-events-auto relative z-10 mt-1.5 text-xs text-primary hover:text-primary-hover"
        >
          {PIPELINE_UI_STRINGS.retryButton}
        </button>
      )}
    </div>
  )
}
