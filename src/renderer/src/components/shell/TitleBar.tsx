import { ChevronLeft, ChevronRight, PanelLeft } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ViewModeToggle } from './ViewModeToggle'
import { useNavigation } from '../../navigation/navigation'
import { useSettingsWindow } from '../../hooks/useSettingsWindow'
import { usePanelWidth } from '../../stores/panelWidths'
import { useRecordingState } from '../../contexts/recording'
import { useIsPlainView } from '../../viewMode/useViewMode'
import { RECONCILE_HINT, useShellHints } from '../../hooks/useShellHints'
import { PlainViewDot, ReconcileDot, RecordingDot, UpdateChip } from './ShellHints'
import { tooltip } from '../tooltip/tooltip'

/** Unter dieser Breite der Seitenleiste rücken Knöpfe und Umschalter zusammen (Platz bis 200 px). */
const COMPACT_BELOW_PX = 248

interface TitleBarProps {
  /** `minimal`: nur die Wortmarke (Ersteinrichtung, Ladezustand). */
  variant?: 'full' | 'minimal'
  sidebarOpen?: boolean
  onToggleSidebar?: () => void
}

/**
 * Titelleiste (Epic #192): Platz für die Ampeln, Seitenleisten-Knopf, ‹ ›,
 * die Ansicht (#203) bündig am rechten Rand der Seitenleiste, Wortmarke in der
 * Mitte. Eingeklappt fehlt die Ansicht, rechts steht dann der Update-Hinweis.
 * Die ganze Leiste zieht das Fenster (`titlebar-drag`), jeder Knopf ist davon
 * ausgenommen.
 */
export default function TitleBar({
  variant = 'full',
  sidebarOpen = true,
  onToggleSidebar
}: TitleBarProps): React.JSX.Element {
  const sidebarWidth = usePanelWidth('sidebar')
  const overSidebar = variant === 'full' && sidebarOpen
  const compact = overSidebar && sidebarWidth < COMPACT_BELOW_PX

  return (
    <div
      className="titlebar-drag relative flex h-11 shrink-0 select-none items-center border-b border-border bg-surface-0 pr-3"
      role="banner"
      aria-label="TheraScript"
    >
      {/* Die Seitenleiste reicht bis zum oberen Fensterrand: ihre Fläche und Kante, ohne Trennlinie */}
      {overSidebar && (
        <span
          className="absolute -bottom-px left-0 top-0 border-r border-border bg-surface-1"
          style={{ width: sidebarWidth }}
          aria-hidden
        />
      )}
      {/* So breit wie die Seitenleiste; pr = deren Innenabstand (8 px) plus Rahmen */}
      <div
        className="relative z-10 flex shrink-0 items-center pl-3 pr-[9px]"
        style={{ minWidth: overSidebar ? sidebarWidth : undefined }}
      >
        {/* Ampeln des Fensters (hiddenInset, trafficLightPosition in main/index.ts) */}
        <span className="w-[68px] shrink-0" aria-hidden />
        {variant === 'full' && (
          <NavigationButtons
            sidebarOpen={sidebarOpen}
            onToggleSidebar={onToggleSidebar}
            compact={compact}
          />
        )}
        {overSidebar && (
          <div className={compact ? 'ml-auto' : 'ml-auto pl-1'}>
            <ViewModeToggle compact={compact} />
          </div>
        )}
      </div>
      {/* Fenstermittig, weicht aber einer breiten Seitenleiste im schmalen Fenster aus */}
      <span
        className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap text-sm font-semibold tracking-tight text-text-primary"
        style={{ left: overSidebar ? `max(50%, ${sidebarWidth + 48}px)` : '50%' }}
        aria-hidden
      >
        TheraScript
      </span>
      {/* Eingeklappt: der Update-Hinweis aus dem Fuss der Seitenleiste wandert hierher */}
      {variant === 'full' && !sidebarOpen && (
        <div className="relative ml-auto">
          <CollapsedUpdateChip />
        </div>
      )}
    </div>
  )
}

function NavigationButtons({
  sidebarOpen,
  onToggleSidebar,
  compact
}: Pick<TitleBarProps, 'sidebarOpen' | 'onToggleSidebar'> & {
  compact: boolean
}): React.JSX.Element {
  const { canBack, canForward, back, forward } = useNavigation()
  const { reconcilePending } = useShellHints()
  // Die Seite unter dem Einstellungsfenster wird nicht durchgeblättert
  const settingsOpen = useSettingsWindow().open
  const { isRecording } = useRecordingState()
  const isPlainView = useIsPlainView()
  // Festes Label plus aria-pressed: der Zustand steckt im «gedrückt», nicht im Namen.
  // Eingeklappt trägt der Knopf, was die Seitenleiste sonst zeigt: die laufende
  // Aufnahme und den Hinweispunkt aus ihrem Fuss (die Aufnahme geht vor), dazu
  // unten den Klartext, weil der Umschalter mit der Leiste verschwindet.
  const hints = sidebarOpen
    ? []
    : [
        isRecording && 'Aufnahme läuft',
        isPlainView && 'Klartext',
        reconcilePending && RECONCILE_HINT
      ].filter(Boolean)
  const dot = sidebarOpen ? undefined : isRecording ? 'recording' : reconcilePending && 'reconcile'

  return (
    <div className={`flex items-center ${compact ? '' : 'gap-0.5'}`}>
      <TitleBarButton
        icon={PanelLeft}
        widthClass={compact ? 'w-[22px]' : 'w-[30px]'}
        label={hints.length > 0 ? `Seitenleiste — ${hints.join(', ')}` : 'Seitenleiste'}
        tooltip="Seitenleiste ein-/ausblenden"
        shortcut="⌃⌘S"
        keyShortcuts="Control+Meta+S"
        pressed={sidebarOpen}
        dot={dot || undefined}
        plainViewDot={!sidebarOpen && isPlainView}
        onClick={() => onToggleSidebar?.()}
      />
      <TitleBarButton
        icon={ChevronLeft}
        widthClass={compact ? 'w-5' : 'w-[30px]'}
        label="Zurück"
        shortcut="⌘["
        keyShortcuts="Meta+["
        disabled={!canBack || settingsOpen}
        onClick={() => back()}
      />
      <TitleBarButton
        icon={ChevronRight}
        widthClass={compact ? 'w-5' : 'w-[30px]'}
        label="Vorwärts"
        shortcut="⌘]"
        keyShortcuts="Meta+]"
        disabled={!canForward || settingsOpen}
        onClick={forward}
      />
    </div>
  )
}

function CollapsedUpdateChip(): React.JSX.Element | null {
  const { updateHint } = useShellHints()
  return updateHint ? <UpdateChip hint={updateHint} /> : null
}

interface TitleBarButtonProps {
  icon: LucideIcon
  widthClass: string
  label: string
  /** Tooltip, falls er vom Namen abweicht (ohne Kürzel). */
  tooltip?: string
  shortcut: string
  /** Dasselbe Kürzel für `aria-keyshortcuts`. */
  keyShortcuts: string
  pressed?: boolean
  dot?: 'recording' | 'reconcile'
  plainViewDot?: boolean
  disabled?: boolean
  onClick: () => void
}

function TitleBarButton({
  icon: Icon,
  widthClass,
  label,
  tooltip: tooltipText,
  shortcut,
  keyShortcuts,
  pressed,
  dot,
  plainViewDot,
  disabled,
  onClick
}: TitleBarButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={keyShortcuts}
      {...tooltip(tooltipText ?? label, shortcut)}
      className={`titlebar-no-drag inline-flex h-[30px] ${widthClass} items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-40 ${
        pressed ? 'bg-surface-2' : ''
      }`}
    >
      <span className="relative inline-flex">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
        {dot === 'recording' && <RecordingDot />}
        {dot === 'reconcile' && <ReconcileDot labelled={false} />}
        {plainViewDot && <PlainViewDot />}
      </span>
    </button>
  )
}
