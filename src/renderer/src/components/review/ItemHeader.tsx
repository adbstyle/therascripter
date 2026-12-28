import type { ReactNode, Ref } from 'react'
import {
  ChevronDown,
  ClipboardCopy,
  FileDown,
  Mic,
  PanelRight,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import { useMenu } from '../common/useMenu'
import { copyButtonColors } from '../../utils/copyButton'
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

interface CopySplitButtonProps {
  viewMode: ViewMode
  textLabel: string
  onCopyText: () => void
  fileLabel: string
  onCopyFile: () => void
}

const COPY_HALF =
  'relative flex h-9 shrink-0 items-center justify-center border transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const COPY_ITEM =
  'flex w-full items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none'

/**
 * Geteilter Knopf: links den Text sofort kopieren, rechts das Menü mit Text und
 * Datei. Die Ansicht bleibt erkennbar — Name im Tooltip und Screenreader, in
 * Klartext zusätzlich die Warnfarbe.
 */
export function CopySplitButton(props: CopySplitButtonProps): React.JSX.Element {
  const { open, rootRef, triggerRef, toggle, choose, onKeyDown } = useMenu()
  const half = `${COPY_HALF} ${copyButtonColors(props.viewMode)}`
  return (
    <div role="group" aria-label="Kopieren" className="flex shrink-0">
      <button
        type="button"
        className={`${half} w-9 rounded-l-lg`}
        onClick={props.onCopyText}
        aria-label={props.textLabel}
        {...tooltip(props.textLabel)}
      >
        <ClipboardCopy className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
      </button>
      <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
        <button
          ref={triggerRef}
          type="button"
          className={`${half} w-7 rounded-r-lg border-l-0`}
          onClick={toggle}
          aria-label="Kopieroptionen"
          aria-haspopup="menu"
          aria-expanded={open}
          {...tooltip('Kopieroptionen')}
        >
          <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
        </button>
        {open && (
          <div
            role="menu"
            aria-label="Kopieroptionen"
            className="absolute right-0 top-full z-30 mt-1 w-max rounded-lg border border-border bg-surface-0 p-1 shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              className={COPY_ITEM}
              onClick={() => choose(props.onCopyText)}
            >
              <ClipboardCopy className="h-4 w-4" strokeWidth={2} aria-hidden />
              {props.textLabel}
            </button>
            <button
              type="button"
              role="menuitem"
              className={COPY_ITEM}
              onClick={() => choose(props.onCopyFile)}
            >
              <FileDown className="h-4 w-4" strokeWidth={2} aria-hidden />
              {props.fileLabel}
            </button>
          </div>
        )}
      </div>
    </div>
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

/** «Aufnahme starten» nur als Symbol, gefüllt in der Aufnahmefarbe. */
export function RecordIconButton({ onClick }: { onClick: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-recording-solid text-white transition-colors hover:bg-recording-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      onClick={onClick}
      aria-label="Aufnahme starten"
      {...tooltip('Aufnahme starten')}
    >
      <Mic className="h-4 w-4" strokeWidth={2} aria-hidden />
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
