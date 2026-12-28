import { openSettings } from '../../stores/settingsWindow'
import { RECONCILE_HINT } from '../../hooks/useShellHints'

/** Chip «Update bereit/verfügbar» bei eingeklappter Seitenleiste → Einstellungen › Updates. */
export function UpdateChip({ hint }: { hint: string }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={() => openSettings('updates')}
      className="titlebar-no-drag flex h-[30px] items-center gap-2 rounded-md px-2 text-left text-xs text-primary transition-colors hover:bg-primary-light/30 hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span aria-hidden className="ml-1 h-1.5 w-1.5 rounded-full bg-primary" />
      <span>{hint}</span>
    </button>
  )
}

/** Punkt am Icon nach einer automatischen Modell-Anpassung (#84). */
export function ReconcileDot({ labelled = true }: { labelled?: boolean }): React.JSX.Element {
  return (
    <span
      aria-label={labelled ? RECONCILE_HINT : undefined}
      aria-hidden={labelled ? undefined : true}
      title={labelled ? RECONCILE_HINT : undefined}
      className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-primary"
    />
  )
}

/** Punkt am Knopf «Seitenleiste», solange bei eingeklappter Leiste aufgenommen wird. */
export function RecordingDot(): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-testid="recording-dot"
      className="absolute -right-0.5 -top-0.5 h-[7px] w-[7px] animate-pulse rounded-full bg-recording"
    />
  )
}

/** Punkt am Knopf «Seitenleiste», solange bei eingeklappter Leiste der Klartext gewählt ist. */
export function PlainViewDot(): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-testid="plain-view-dot"
      className="absolute -bottom-0.5 -right-0.5 h-[7px] w-[7px] rounded-full bg-warning"
    />
  )
}
