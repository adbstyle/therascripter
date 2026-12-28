import { Eye, HatGlasses } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ViewMode } from '../../../../shared/types/ViewMode'
import { useViewMode } from '../../viewMode/useViewMode'
import { setViewMode } from '../../viewMode/viewModeStore'
import { tooltip } from '../tooltip/tooltip'

const OPTIONS: Array<{ mode: ViewMode; label: string; icon: LucideIcon }> = [
  { mode: 'pseudonymized', label: 'Pseudonymisiert', icon: HatGlasses },
  { mode: 'plain', label: 'Klartext', icon: Eye }
]

/**
 * Issue #203 — global switch between the pseudonymized and the Klartext view
 * (AK 1). An icon-only segmented control rather than a single toggle: both views
 * stay visible, the active one is highlighted and announced via aria-pressed
 * (AK 2). The names are in aria-label and tooltip. It belongs to the sidebar and
 * is hidden with it; the sidebar button then marks the Klartext view. The hat
 * with glasses stands for pseudonymization everywhere (see NotePage).
 */
export function ViewModeToggle({
  compact = false
}: {
  /** Schmale Seitenleiste: schmalere Knöpfe. */
  compact?: boolean
}): React.JSX.Element {
  const current = useViewMode()

  return (
    <div
      role="group"
      aria-label="Ansicht"
      className="titlebar-no-drag flex items-center rounded-md bg-surface-2 p-0.5"
    >
      {OPTIONS.map(({ mode, label, icon: Icon }) => {
        const active = current === mode
        return (
          <button
            key={mode}
            type="button"
            aria-label={label}
            aria-pressed={active}
            {...tooltip(label)}
            onClick={() => {
              if (!active) setViewMode(mode)
            }}
            className={`flex h-[26px] ${compact ? 'w-[22px]' : 'w-[28px]'} items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              active
                ? mode === 'plain'
                  ? 'border-warning-border bg-warning-bg shadow-sm'
                  : 'border-transparent bg-surface-0 text-text-primary shadow-sm dark:bg-surface-3'
                : 'border-transparent text-text-tertiary hover:text-text-secondary'
            }`}
          >
            <Icon
              className={`h-4 w-4 ${active && mode === 'plain' ? 'text-warning' : ''}`}
              strokeWidth={1.75}
              aria-hidden
            />
          </button>
        )
      })}
    </div>
  )
}
