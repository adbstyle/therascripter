import type { SessionStatusInfo } from './useSessionStatus'

/** Balken des laufenden Schritts; ohne `percent` zwischen zwei Schritten. */
export function ProgressBar({
  label,
  percent
}: NonNullable<SessionStatusInfo['progress']>): React.JSX.Element {
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-surface-2"
      role="progressbar"
      aria-valuenow={percent ?? undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      {percent === null ? (
        <div className="h-full w-1/4 animate-pulse rounded-full bg-surface-3" />
      ) : (
        <div
          className="h-full rounded-full bg-primary transition-all duration-300"
          style={{ width: `${percent}%` }}
        />
      )}
    </div>
  )
}
