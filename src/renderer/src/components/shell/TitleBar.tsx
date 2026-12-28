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

interface TitleBarProps {
  /** `minimal`: nur die leere Zieh-Zeile (Ersteinrichtung, Ladezustand). */
  variant?: 'full' | 'minimal'
  sidebarOpen?: boolean
  onToggleSidebar?: () => void
}

/**
 * Kopfzeile (Epic #192): Platz für die Ampeln, Seitenleisten-Knopf, ‹ › und
 * die Ansicht (#203). Bei offener Seitenleiste ist sie nur deren Kopf und liegt
 * darüber, die Inhaltsspalte beginnt ganz oben. Eingeklappt ist sie eine Zeile
 * über die ganze Breite, ohne Ansicht, rechts mit dem Update-Hinweis. Sie zieht
 * das Fenster (`titlebar-drag`), jeder Knopf ist davon ausgenommen.
 */
export default function TitleBar({
  variant = 'full',
  sidebarOpen = true,
  onToggleSidebar
}: TitleBarProps): React.JSX.Element {
  const sidebarWidth = usePanelWidth('sidebar')
  const full = variant === 'full'
  const overSidebar = full && sidebarOpen
  // Die untere Linie bleibt als Rahmen bestehen, damit die Knöpfe gleich hoch sitzen.
  // pr über der Seitenleiste = deren Innenabstand (8 px), dazu der rechte Rahmen
  const layout = overSidebar
    ? 'absolute left-0 top-0 z-10 border-b border-r border-border border-b-transparent bg-surface-1 pr-2'
    : `shrink-0 bg-surface-0 pr-3 ${full ? 'border-b border-border' : ''}`

  return (
    <div
      className={`titlebar-drag flex h-11 select-none items-center gap-1 pl-3 ${layout}`}
      style={overSidebar ? { width: sidebarWidth } : undefined}
      role="banner"
      aria-label="TheraScript"
    >
      {/* Ampeln des Fensters (hiddenInset, trafficLightPosition in main/index.ts) */}
      <span className="w-16 shrink-0" aria-hidden />
      {full && <NavigationButtons sidebarOpen={sidebarOpen} onToggleSidebar={onToggleSidebar} />}
      {overSidebar && (
        <div className="ml-auto">
          <ViewModeToggle />
        </div>
      )}
      {/* Eingeklappt: der Update-Hinweis aus dem Fuss der Seitenleiste wandert hierher */}
      {full && !sidebarOpen && (
        <div className="ml-auto">
          <CollapsedUpdateChip />
        </div>
      )}
    </div>
  )
}

function NavigationButtons({
  sidebarOpen,
  onToggleSidebar
}: Pick<TitleBarProps, 'sidebarOpen' | 'onToggleSidebar'>): React.JSX.Element {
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
    <div className="flex items-center gap-0.5">
      <TitleBarButton
        icon={PanelLeft}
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
        label="Zurück"
        shortcut="⌘["
        keyShortcuts="Meta+["
        disabled={!canBack || settingsOpen}
        onClick={() => back()}
      />
      <TitleBarButton
        icon={ChevronRight}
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
      className={`titlebar-no-drag inline-flex h-[30px] w-[30px] items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-40 ${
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
