import { Info, RotateCw } from 'lucide-react'
import type { LiteratureCoverage } from '../../../../shared/types/Search'

/**
 * What the hits leave out (#282 AC9, #283 AC5). The counts belong to the
 * answer shown, not to the live state: a work that is ready by now was still
 * missing when these hits were computed.
 */
export function LiteratureCoverageNotice({
  coverage,
  singleWork,
  onRetry
}: {
  coverage: LiteratureCoverage
  /** Search inside one work. */
  singleWork: boolean
  onRetry: () => void
}): React.JSX.Element | null {
  const { pending } = coverage
  const limited = coverage.unreadable + coverage.partial
  if (pending === 0 && limited === 0) return null
  return (
    <div
      role="note"
      aria-label="Unvollständige Treffer"
      className="flex gap-2.5 rounded-lg border border-info-border bg-info-bg px-3 py-2.5 text-sm text-info-text"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        {pending > 0 && (
          <p>
            {singleWork
              ? 'Dieses Werk wird noch aufbereitet. Es fehlen noch Textstellen.'
              : pending === 1
                ? '1 Werk wird noch aufbereitet und fehlt ganz oder teilweise in diesen Treffern.'
                : `${pending.toLocaleString('de-CH')} Werke werden noch aufbereitet und fehlen ganz oder teilweise in diesen Treffern.`}
          </p>
        )}
        {limited > 0 && (
          <p>
            {singleWork
              ? 'Dieses Werk ist nicht oder nur teilweise lesbar.'
              : limited === 1
                ? '1 Werk ist nicht oder nur teilweise lesbar.'
                : `${limited.toLocaleString('de-CH')} Werke sind nicht oder nur teilweise lesbar.`}
          </p>
        )}
        {pending > 0 && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-0 px-2.5 py-1 text-xs text-text-primary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            Erneut suchen
          </button>
        )}
      </div>
    </div>
  )
}
