import { useContext, type HTMLAttributes, type ReactNode } from 'react'
import { useShellHints } from '../../hooks/useShellHints'
import { UpdateChip } from './ShellHints'
import { ShellNoticesContext, SidebarCollapsedContext } from './shellBarContext'

interface PageBarProps {
  /** Ein String wird zur Seitenüberschrift; sonst ein eigener Knoten. */
  title: ReactNode
  /** Zusätzliche Klassen und Attribute der Titelspalte. */
  titleProps?: HTMLAttributes<HTMLDivElement> & { 'data-search-hit'?: string }
  /** Direkt nach dem Titel (Anzahl). */
  titleExtra?: ReactNode
  actions?: ReactNode
}

/**
 * Die eine Kopfzeile jeder Seite, 44 px samt Linie: auf der Höhe der
 * Fensterknöpfe und der Tabs der rechten Seitenleiste, fest über dem scrollenden
 * Inhalt. Sie zieht nicht selbst (den Zieh-Streifen legt `AppShell`); alles
 * Klickbare darin ist `titlebar-no-drag`. `--bar-start` hält bei eingeklappter
 * Seitenleiste den Platz für Fensterknöpfe und Navigation frei.
 */
export function PageBar({
  title,
  titleProps,
  titleExtra,
  actions
}: PageBarProps): React.JSX.Element {
  const collapsed = useContext(SidebarCollapsedContext)
  const notices = useContext(ShellNoticesContext)
  const { className = '', ...rest } = titleProps ?? {}
  return (
    <div className="shrink-0">
      <header
        data-testid="page-bar"
        className="flex h-11 items-center gap-3 border-b border-border bg-surface-0 pl-[var(--bar-start,24px)] pr-3"
      >
        <div {...rest} className={`flex min-w-0 flex-1 items-center gap-3 ${className}`}>
          {typeof title === 'string' ? (
            <h1 className="truncate text-base font-semibold text-text-primary">{title}</h1>
          ) : (
            title
          )}
          {titleExtra}
        </div>
        {collapsed && <CollapsedUpdateChip />}
        {actions && (
          <div className="titlebar-no-drag flex shrink-0 items-center gap-1">{actions}</div>
        )}
      </header>
      {notices}
    </div>
  )
}

/** Eingeklappt: der Update-Hinweis aus dem Fuss der Seitenleiste wandert in die Zeile. */
export function CollapsedUpdateChip(): React.JSX.Element | null {
  const { updateHint } = useShellHints()
  return updateHint ? <UpdateChip hint={updateHint} /> : null
}
