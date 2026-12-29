import { ChevronDown, Plus } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useMenu } from '../common/useMenu'
import { tooltip } from '../tooltip/tooltip'

export interface AddAction {
  label: string
  icon: LucideIcon
  iconClassName?: string
  disabled?: boolean
  onSelect: () => void
}

const BUTTON =
  'inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-primary-solid text-white transition-colors hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60'

/** Das blaue «+» einer Übersicht: mit einer Aktion direkt, sonst als Menü. */
export function AddButton({
  label,
  actions
}: {
  /** Zugänglicher Name des Menüknopfs bei mehreren Aktionen. */
  label: string
  actions: AddAction[]
}): React.JSX.Element {
  const { open, rootRef, triggerRef, toggle, choose, onKeyDown } = useMenu()

  if (actions.length === 1) {
    const [only] = actions
    return (
      <button
        type="button"
        aria-label={only.label}
        aria-busy={only.disabled || undefined}
        {...tooltip(only.label)}
        disabled={only.disabled}
        onClick={only.onSelect}
        className={`titlebar-no-drag w-8 ${BUTTON}`}
      >
        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
    )
  }

  return (
    <div ref={rootRef} className="titlebar-no-drag relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        {...tooltip(label)}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={`pl-2.5 pr-2 ${BUTTON}`}
      >
        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-30 mt-1 min-w-[220px] rounded-lg border border-border bg-surface-0 p-1 shadow-lg"
        >
          {actions.map(({ label: text, icon: Icon, iconClassName, disabled, onSelect }) => (
            <button
              key={text}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => choose(onSelect)}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none disabled:opacity-50"
            >
              <Icon className={`h-4 w-4 ${iconClassName ?? ''}`} strokeWidth={1.75} aria-hidden />
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
