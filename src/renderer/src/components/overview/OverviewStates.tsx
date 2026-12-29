import { RotateCw, TextSearch } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const OUTLINE_BUTTON =
  'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface-0 px-3 text-sm text-text-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-60'

const CENTERED = 'flex flex-col items-center gap-2 px-6 py-12 text-center text-text-secondary'

/** «7 von 23 Einträgen» — nur bei einer Eingrenzung (leer: die Zeile entfällt). */
export function ResultCount({ text }: { text: string }): React.JSX.Element {
  return (
    <p role="status" className="pb-1 text-xs text-text-secondary empty:hidden">
      {text}
    </p>
  )
}

export function NoMatches({
  text,
  onReset
}: {
  text: string
  /** Hebt Suchbegriff, Hauptauswahl und Filter auf. */
  onReset: () => void
}): React.JSX.Element {
  return (
    <div className={CENTERED}>
      <p className="text-base font-semibold text-text-primary">Nichts gefunden</p>
      <p className="text-sm">{text}</p>
      <button type="button" className={`mt-2 ${OUTLINE_BUTTON}`} onClick={onReset}>
        Suche und Filter zurücksetzen
      </button>
    </div>
  )
}

export interface EmptyAction {
  label: string
  icon: LucideIcon
  disabled?: boolean
  onSelect: () => void
}

export function EmptyOverview({
  icon: Icon,
  title,
  text,
  actions
}: {
  icon: LucideIcon
  title: string
  text: string
  actions: EmptyAction[]
}): React.JSX.Element {
  return (
    <div className={`${CENTERED} pt-28`}>
      <Icon className="h-7 w-7" strokeWidth={1.5} aria-hidden />
      <h2 className="text-base font-semibold text-text-primary">{title}</h2>
      <p className="max-w-[400px] text-sm">{text}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {actions.map(({ label, icon: ActionIcon, disabled, onSelect }) => (
          <button
            key={label}
            type="button"
            className={OUTLINE_BUTTON}
            disabled={disabled}
            onClick={onSelect}
          >
            <ActionIcon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function LoadError({
  title,
  onRetry
}: {
  title: string
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className={`${CENTERED} pt-28`} role="alert">
      <p className="text-base font-semibold text-text-primary">{title}</p>
      <p className="text-sm">Ihre Daten sind nicht verändert. Versuchen Sie es noch einmal.</p>
      <button type="button" className={`mt-2 ${OUTLINE_BUTTON}`} onClick={onRetry}>
        <RotateCw className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        Erneut laden
      </button>
    </div>
  )
}

export function Loading(): React.JSX.Element {
  return (
    <p role="status" className="pt-28 text-center text-sm text-text-tertiary">
      Laden …
    </p>
  )
}

/** Führt mit dem Begriff in die Suche in den Texten; steht unter der Liste. */
export function SearchInTexts({
  text,
  onClick
}: {
  text: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      className="titlebar-no-drag mt-3 flex w-full items-center gap-2.5 rounded-lg border border-border px-3 py-2.5 text-left text-sm text-text-primary hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <TextSearch className="h-4 w-4 shrink-0 text-text-tertiary" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{text}</span>
    </button>
  )
}
