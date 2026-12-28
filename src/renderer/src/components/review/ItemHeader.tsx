import type { ReactNode, Ref } from 'react'
import { ClipboardCopy, FileDown, PanelRight, Trash2, type LucideIcon } from 'lucide-react'
import { copyButtonClass } from '../../utils/copyButton'
import type { ViewMode } from '../../../../shared/types/ViewMode'
import { tooltip } from '../tooltip/tooltip'

interface ItemHeaderProps {
  /** Symbol der Art (wie auf der Karte) und Titel. */
  title: ReactNode
  /** Zusätzliche Klassen und Attribute der Titelspalte. */
  titleProps?: React.HTMLAttributes<HTMLDivElement> & { 'data-search-hit'?: string }
  actions: ReactNode
  /** Zeile 2: Datum und Patientendossiers. */
  meta: ReactNode
  /** Weitere Zeilen (Notiz: Status). */
  children?: ReactNode
}

/**
 * Gemeinsamer Kopfbereich einer geöffneten Aufnahme, eines Dokuments und einer
 * Notiz. Kein Schliessen-Knopf (Epic #192): zurück über ‹, ⌘[ oder Esc.
 */
export function ItemHeader({
  title,
  titleProps,
  actions,
  meta,
  children
}: ItemHeaderProps): React.JSX.Element {
  const { className = '', ...rest } = titleProps ?? {}
  return (
    // Container-Query: der Kopf misst seinen eigenen Platz (Seitenleiste und Übersicht
    // nehmen dem Text Breite, die Fensterbreite sagt darüber nichts).
    <div className="@container border-b border-border">
      {/* Neben der rechten Seitenleiste wird es eng: die Aktionen brechen um */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-4">
        <div {...rest} className={`flex flex-1 items-center gap-3 ${className}`}>
          {title}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
      </header>
      {/* Eingerückt auf die Titelspalte (Symbol 20 px + Abstand 12 px) */}
      <div className="-mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 pb-3 pl-14 pr-6">
        {meta}
      </div>
      {children}
    </div>
  )
}

interface CopyButtonsProps {
  viewMode: ViewMode
  textLabel: string
  onCopyText: () => void
  fileLabel: string
  onCopyFile: () => void
}

/**
 * Beide Kopier-Knöpfe nur als Symbol. Die Ansicht bleibt erkennbar — Name im
 * Tooltip und Screenreader, in Klartext zusätzlich die Warnfarbe.
 */
export function CopyButtons(props: CopyButtonsProps): React.JSX.Element {
  return (
    <>
      <button
        type="button"
        className={copyButtonClass(props.viewMode)}
        onClick={props.onCopyText}
        aria-label={props.textLabel}
        {...tooltip(props.textLabel)}
      >
        <ClipboardCopy className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      </button>
      <button
        type="button"
        className={copyButtonClass(props.viewMode)}
        onClick={props.onCopyFile}
        aria-label={props.fileLabel}
        {...tooltip(props.fileLabel)}
      >
        <FileDown className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      </button>
    </>
  )
}

/** Neutraler Knopf des Kopfbereichs, nur als Symbol mit Name und Tooltip. */
export function HeaderIconButton({
  label,
  icon: Icon,
  onClick,
  buttonRef,
  disabled,
  busy
}: {
  label: string
  icon: LucideIcon
  onClick: () => void
  buttonRef?: Ref<HTMLButtonElement>
  disabled?: boolean
  busy?: boolean
}): React.JSX.Element {
  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      // Während des Laufs nicht `disabled`: der Fokus bliebe nicht
      aria-disabled={busy || undefined}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-0 text-text-secondary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onClick={onClick}
      aria-label={label}
      {...tooltip(label)}
    >
      <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
    </button>
  )
}

export function DeleteButton({
  label,
  title = 'Löschen',
  onClick
}: {
  label: string
  title?: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-0 text-text-secondary transition-colors hover:border-error-border hover:bg-error-bg hover:text-error-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      onClick={onClick}
      aria-label={label}
      {...tooltip(title)}
    >
      <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
    </button>
  )
}

export function PanelToggle({
  shown,
  onClick,
  buttonRef
}: {
  shown: boolean
  onClick: () => void
  buttonRef: Ref<HTMLButtonElement>
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${shown ? 'bg-surface-2 text-text-primary' : 'bg-surface-0 text-text-secondary'}`}
      ref={buttonRef}
      onClick={onClick}
      aria-label="Übersicht ein-/ausblenden"
      aria-pressed={shown}
      {...tooltip('Übersicht ein-/ausblenden')}
    >
      <PanelRight className="h-4 w-4" strokeWidth={1.75} aria-hidden />
    </button>
  )
}
