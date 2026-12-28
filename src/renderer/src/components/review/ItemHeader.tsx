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
import { ICON_BUTTON, ICON_BUTTON_BASE } from '../common/iconButton'
import { useMenu } from '../common/useMenu'
import { PageBar } from '../shell/PageBar'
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
  return (
    // Container-Query: der Kopf misst seinen eigenen Platz (Seitenleiste und Übersicht
    // nehmen dem Text Breite, die Fensterbreite sagt darüber nichts).
    <div className="@container">
      <PageBar title={title} titleProps={titleProps} actions={actions} />
      {/* Eingerückt auf die Titelspalte (Symbol 20 px + Abstand 12 px) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pb-1 pl-14 pr-6 pt-2.5">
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
  'titlebar-no-drag relative flex h-8 shrink-0 items-center justify-center transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const COPY_ITEM =
  'flex w-full items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none'

/**
 * Geteilter Knopf: links den Text sofort kopieren, rechts das Menü mit Text und
 * Datei. Die Ansicht bleibt erkennbar — Name im Tooltip und Screenreader, in
 * Klartext zusätzlich die Warnfarbe.
 */
export function CopySplitButton(props: CopySplitButtonProps): React.JSX.Element {
  const { open, rootRef, triggerRef, toggle, choose, onKeyDown } = useMenu()
  // In Ruhe ohne Fläche; beide Hälften zeigen sich zusammen, die bediente dunkler
  const plain = props.viewMode === 'plain'
  const colors = (active: boolean): string =>
    plain
      ? copyButtonColors(props.viewMode)
      : `hover:bg-surface-3 hover:text-text-primary ${
          active
            ? 'bg-surface-3 text-text-primary'
            : `text-text-secondary ${open ? 'bg-surface-2' : 'group-hover/copy:bg-surface-2'}`
        }`
  return (
    <div role="group" aria-label="Kopieren" className="group/copy flex shrink-0 gap-0.5">
      <button
        type="button"
        className={`${COPY_HALF} w-8 rounded-lg ${colors(false)}`}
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
          className={`${COPY_HALF} w-4 rounded-md ${colors(open)}`}
          onClick={toggle}
          aria-label="Kopieroptionen"
          aria-haspopup="menu"
          aria-expanded={open}
          {...tooltip('Kopieroptionen')}
        >
          <ChevronDown className="h-2.5 w-2.5 shrink-0" strokeWidth={2.5} aria-hidden />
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
      className={`${ICON_BUTTON} disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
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
      className="titlebar-no-drag flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-recording-solid text-white transition-colors hover:bg-recording-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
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
      className={`${ICON_BUTTON_BASE} text-text-secondary hover:bg-error-bg hover:text-error-text`}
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
      className={shown ? `${ICON_BUTTON_BASE} bg-surface-2 text-text-primary` : ICON_BUTTON}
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
