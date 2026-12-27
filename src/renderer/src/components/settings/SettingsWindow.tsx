import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'
import { useRecordingState } from '../../contexts/recording'
import { isOtherDialogOpen } from '../../navigation/navigation'
import { closeSettings, type SettingsSection } from '../../stores/settingsWindow'
import { trapFocus } from '../../utils/focusTrap'
import AboutPage from '../AboutPage'
import AppearanceSettings from '../AppearanceSettings'
import BlocklistManager from '../BlocklistManager'
import AiSettings from '../ai/AiSettings'
import WhatsNewHistory from '../whatsnew/WhatsNewHistory'
import ModelsSettings from './ModelsSettings'
import DataPrivacySettings from './DataPrivacySettings'
import FeedbackSettings from './FeedbackSettings'
import { SettingsNav } from './SettingsNav'
import { SectionTitle } from './SettingsUi'
import { SettingsRecordingPill } from './SettingsRecordingPill'
import UpdateSettings from './UpdateSettings'
import { tooltip } from '../tooltip/tooltip'

interface Section {
  title: string
  Content: () => React.JSX.Element | null
  /** Der Bereich setzt seine Überschrift selbst (mit Zähler oder Logo). */
  ownTitle?: boolean
}

const SECTIONS: Record<SettingsSection, Section> = {
  sperrliste: { title: 'Sperrliste', Content: BlocklistManager, ownTitle: true },
  darstellung: { title: 'Darstellung', Content: AppearanceSettings },
  modelle: { title: 'Modelle', Content: ModelsSettings },
  ki: { title: 'KI-Verbindungen', Content: AiSettings },
  daten: { title: 'Daten & Datenschutz', Content: DataPrivacySettings },
  updates: { title: 'Updates', Content: UpdateSettings },
  neuerungen: { title: 'Neuerungen', Content: WhatsNewHistory },
  feedback: { title: 'Feedback', Content: FeedbackSettings },
  ueber: { title: 'Über', Content: AboutPage, ownTitle: true }
}

/**
 * Das Einstellungsfenster: Schleier über dem ganzen App-Fenster, darin mittig der Dialog mit
 * Bereichsliste und Inhalt. Verschachtelte Dialoge liegen nur über dem Fenster.
 */
export function SettingsWindow({ section }: { section: SettingsSection }): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const { isRecording, duration } = useRecordingState()
  const { title, Content, ownTitle } = SECTIONS[section]

  // Auch nach einem Bereichswechsel: der Fokus bleibt nie auf `body`
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus()
  }, [section])

  useEffect(() => {
    // Capture-Phase: Esc erreicht die Seite darunter (Editor, Notiz) nicht
    function onKeyDown(event: KeyboardEvent): void {
      if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Tab')) return
      // Ein Dialog im Fenster hat Esc und Tab für sich
      if (isOtherDialogOpen()) return
      if (event.key === 'Tab') {
        trapFocus(event, dialogRef.current)
        return
      }
      // Ein offenes Menü schliesst sich selbst
      if (dialogRef.current?.querySelector('[role="menu"]')) return
      event.preventDefault()
      event.stopPropagation()
      closeSettings()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div
      data-testid="settings-scrim"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/[0.42]"
      onMouseDown={(event) => {
        // mousedown statt click: eine aus dem Fenster gezogene Textauswahl
        // schliesst nicht
        if (event.target !== event.currentTarget) return
        // Sonst zöge der Browser den zurückgegebenen Fokus auf body
        event.preventDefault()
        if (!isOtherDialogOpen()) closeSettings()
      }}
    >
      {/* [contain:layout] macht das Fenster zum Bezugsrahmen für die
          `fixed`-Elemente von DialogShell: verschachtelte Dialoge und ihr
          Schleier bedecken nur das Fenster */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-settings-window=""
        tabIndex={-1}
        className="titlebar-no-drag flex h-[min(800px,calc(100vh-64px))] w-[min(1024px,calc(100vw-48px))] flex-col overflow-hidden rounded-xl border border-border bg-surface-0 shadow-[0_24px_60px_rgba(0,0,0,0.32)] outline-none [contain:layout]"
      >
        <div className="flex h-[52px] shrink-0 items-center gap-3 border-b border-border pl-5 pr-3">
          <div id={titleId} className="flex-1 text-base font-semibold text-text-primary">
            Einstellungen
          </div>
          {isRecording && <SettingsRecordingPill duration={duration} />}
          <button
            type="button"
            onClick={() => closeSettings()}
            aria-label="Einstellungen schliessen"
            {...tooltip('Schliessen', 'Esc')}
            className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <SettingsNav section={section} />
          {/* key: jeder Bereich beginnt oben */}
          {/* Fokussierbar: sonst liesse sich ein Bereich ohne Bedienelemente
              («Neuerungen») nicht mit der Tastatur scrollen */}
          <div
            key={section}
            role="region"
            aria-label={`Inhalt: ${title}`}
            tabIndex={0}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-[22px] pb-7 pt-[18px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary min-[900px]:px-8 min-[900px]:pb-10 min-[900px]:pt-6"
          >
            {!ownTitle && <SectionTitle className="mb-1">{title}</SectionTitle>}
            <Content />
          </div>
        </div>
      </div>
    </div>
  )
}
