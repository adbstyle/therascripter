import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useMenu } from '../common/useMenu'
import { usePopoverPlacement } from '../../hooks/usePopoverPlacement'
import { tooltip } from '../tooltip/tooltip'

export interface RowAction {
  label: string
  icon: LucideIcon
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

interface OverviewRowProps {
  icon: LucideIcon
  /** Zugänglicher Name des Symbols (Art des Objekts). */
  iconLabel: string
  title: string
  /** Ohne: die Zeile ist nicht zu öffnen. */
  onOpen?: () => void
  /** Faktenzeile, mit « · » verbunden. */
  facts: ReactNode[]
  /** Stand (Text, «Erneut versuchen»), am Ende der Faktenzeile. */
  stand?: ReactNode
  /** Unter der Faktenzeile: Balken und Hinweise. */
  details?: ReactNode
  /** Rechts vor dem Menü. */
  time?: ReactNode
  actions: RowAction[]
  /** Auswahl am «…»-Knopf (z. B. Dossiers zuordnen). */
  popover?: ReactNode
  onMenuOpenChange?: (open: boolean) => void
  'data-session-id'?: string
  'data-anchor-id'?: string
}

/**
 * Die eine Zeile aller Übersichten: Symbol, Titel (die ganze Zeile öffnet),
 * Faktenzeile, Zeit und «…». Ohne `contain` und ohne `z-index`: beides
 * schnitte die Menüs und Auswahlen der Zeile ab.
 */
export function OverviewRow({
  icon: Icon,
  iconLabel,
  title,
  onOpen,
  facts,
  stand,
  details,
  time,
  actions,
  popover,
  onMenuOpenChange,
  'data-session-id': dataSessionId,
  'data-anchor-id': dataAnchorId
}: OverviewRowProps): React.JSX.Element {
  const shown = [...facts, stand].filter(Boolean)
  return (
    <article
      className="group relative -mx-2 flex min-h-[58px] items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-surface-1"
      aria-label={`${iconLabel}: ${title}`}
      data-session-id={dataSessionId}
      data-anchor-id={dataAnchorId}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-lg bg-surface-2 text-text-secondary">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} role="img" aria-label={iconLabel} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 text-sm font-semibold text-text-primary">
          {onOpen ? (
            <button
              type="button"
              data-row-open=""
              onClick={onOpen}
              aria-label={`${title} öffnen`}
              className="min-w-0 truncate text-left font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary"
            >
              {title}
            </button>
          ) : (
            <span className="min-w-0 truncate">{title}</span>
          )}
        </p>
        {shown.length > 0 && (
          <p className="break-words text-xs text-text-secondary">
            {shown.map((fact, index) => (
              <span key={index}>
                {index > 0 && ' · '}
                {fact}
              </span>
            ))}
          </p>
        )}
        {details}
      </div>
      {time}
      <RowMenu title={title} actions={actions} popover={popover} onOpenChange={onMenuOpenChange} />
    </article>
  )
}

function RowMenu({
  title,
  actions,
  popover,
  onOpenChange
}: {
  title: string
  actions: RowAction[]
  popover?: ReactNode
  onOpenChange?: (open: boolean) => void
}): React.JSX.Element {
  const { open, rootRef, triggerRef, toggle, choose, onKeyDown } = useMenu()
  const report = useRef(onOpenChange)
  report.current = onOpenChange

  useEffect(() => {
    if (!open) return
    report.current?.(true)
    return () => report.current?.(false)
  }, [open])

  return (
    <div ref={rootRef} className="titlebar-no-drag relative shrink-0" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Aktionen für «${title}»`}
        {...tooltip('Aktionen')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      </button>
      {open && <RowMenuList title={title} actions={actions} onChoose={choose} />}
      {popover}
    </div>
  )
}

function RowMenuList({
  title,
  actions,
  onChoose
}: {
  title: string
  actions: RowAction[]
  onChoose: (action: () => void) => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  // Am unteren Rand klappt das Menü nach oben
  const { side } = usePopoverPlacement(ref, ref)
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Aktionen für «${title}»`}
      className={`absolute right-0 z-30 min-w-[220px] rounded-lg border border-border bg-surface-0 p-1 shadow-lg ${
        side === 'top' ? 'bottom-full mb-1' : 'top-full mt-1'
      }`}
    >
      {actions.map(({ label, icon: Icon, danger, disabled, onSelect }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          disabled={disabled}
          onClick={() => onChoose(onSelect)}
          className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm focus-visible:outline-none disabled:opacity-50 ${
            danger
              ? 'text-error-text hover:bg-error-bg focus-visible:bg-error-bg'
              : 'text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2'
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}
