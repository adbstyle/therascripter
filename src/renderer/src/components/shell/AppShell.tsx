import { useEffect, useRef, useState } from 'react'
import TitleBar from './TitleBar'
import Sidebar from './Sidebar'
import RouteView from './RouteView'
import { SearchHost } from '../search/SearchHost'
import { FindHost } from '../search/FindBar'
import { SettingsHost } from '../settings/SettingsHost'
import { WhatsNewDialog } from '../whatsnew/WhatsNewDialog'
import { PageScroll } from './PageScroll'
import { ShellNoticesContext, SidebarCollapsedContext } from './shellBarContext'
import MicrophoneBanner from '../MicrophoneBanner'
import ToolsBlockedBanner from '../ToolsBlockedBanner'
import { useNavigation } from '../../navigation/navigation'
import { useRecordingState } from '../../contexts/recording'
import { useToolHealth } from '../../hooks/useToolHealth'
import { useSidebarOpen } from '../../hooks/useSidebarOpen'
import { useFullScreen } from '../../hooks/useFullScreen'
import { useRememberOpenedRoute } from '../../hooks/useRememberOpenedRoute'
import { useAiRequestNavigation } from '../../hooks/useAiRequestNavigation'
import { pruneScrollPositions } from '../../navigation/useScrollRestoration'

/**
 * Platz vor dem Seitentitel bei eingeklappter Seitenleiste: 12 px Rand, 72 px
 * Ampeln, 4 px, die drei Knöpfe der Kopfzeile (94 px) und 12 px Abstand = 194 px.
 * Im Vollbild ohne Ampeln: 8 px Rand, 94 px Knöpfe, 12 px Abstand = 114 px.
 */
const BAR_START_COLLAPSED_WINDOW = '[--bar-start-collapsed:194px]'
const BAR_START_COLLAPSED_FULL_SCREEN = '[--bar-start-collapsed:114px]'

/**
 * App-Shell (Epic #192): Seitenleiste und Inhaltsspalte, beide ab dem oberen
 * Fensterrand. Die Kopfzeile (`TitleBar`) liegt darüber, eingeklappt auf
 * derselben Höhe wie die `PageBar` jeder Seite. Die Hinweise reicht die Shell
 * an die `PageBar` weiter, die sie unter ihrer Zeile zeigt. Jedes Glied der
 * Flex-Kette bis zum Scroll-Container braucht `min-h-0`, sonst wächst der Inhalt
 * über das Fenster hinaus, statt zu scrollen.
 */
export default function AppShell(): React.JSX.Element {
  const { entryId, anchorId, entryIds, consumeAnchor } = useNavigation()
  const { isRecording, isStarting, microphone } = useRecordingState()
  const toolHealth = useToolHealth()
  const { sidebarOpen, toggleSidebar } = useSidebarOpen()
  const fullScreen = useFullScreen()
  const collapseSidebar = (viaKeyboard: boolean): void => {
    // Mit dem Griff verschwände der Fokus; er geht an den Knopf der Titelleiste
    if (viaKeyboard) {
      document.querySelector<HTMLElement>('button[aria-label="Seitenleiste"]')?.focus()
    }
    toggleSidebar()
  }
  // «Zuletzt geöffnet» (#213) — auch bei ausgeblendeter Seitenleiste
  useRememberOpenedRoute()
  // Anfrage einer KI-Anwendung (#260)
  useAiRequestNavigation()
  // Pro App-Lauf ausgeblendet; nach dem nächsten Start kommt der Hinweis wieder
  const [toolsHintDismissed, setToolsHintDismissed] = useState(false)
  const scrollPositions = useRef(new Map<number, number>())
  // Verworfene Verlaufseinträge (Limit, neuer Zweig, purge) brauchen keine Position mehr
  const liveIds = entryIds.join(',')
  useEffect(() => {
    pruneScrollPositions(
      scrollPositions.current,
      liveIds.split(',').map((id) => Number(id))
    )
  }, [liveIds])

  // Beide Hinweise nie während einer Aufnahme
  const toolsBlocked = toolHealth.state?.status === 'blocked' && !toolsHintDismissed
  const toolsHintShown = toolsBlocked && !isRecording
  const microphoneHintShown = !!microphone.hint && !isRecording
  // Die Neuerungen kommen erst nach den Start-Hinweisen (#151 AK 3) und nie in
  // eine Aufnahme hinein — eine Aufnahme behandelt keinen Hinweis
  const startupHintsHandled =
    !isRecording &&
    !isStarting &&
    microphone.checked &&
    toolHealth.state !== null &&
    toolHealth.state.status !== 'checking' &&
    !toolsBlocked &&
    !microphone.hint

  const notices = (
    <>
      {/* Von macOS blockierte Werkzeuge (Issue #168) — nie während einer Aufnahme */}
      {toolsHintShown && toolHealth.state && (
        <ToolsBlockedBanner
          state={toolHealth.state}
          checking={toolHealth.checking}
          onOpenGuide={toolHealth.openGuide}
          onRecheck={() => void toolHealth.recheck()}
          onDismiss={() => setToolsHintDismissed(true)}
        />
      )}

      {/* Mikrofon-Berechtigung (Issue #161) — nie während einer Aufnahme */}
      {microphoneHintShown && microphone.hint && (
        <MicrophoneBanner
          variant={microphone.hint}
          onAllow={microphone.allow}
          onOpenSettings={microphone.openSettings}
          onDismiss={microphone.dismiss}
        />
      )}
    </>
  )

  return (
    <div className="relative flex h-screen flex-col bg-surface-0">
      {/* Zieht das Fenster über die ganze Kopfzeile. Muss im DOM vor allem anderen
          stehen: macOS schneidet Löcher nur mit späteren `no-drag`-Elementen,
          z-index zählt nicht */}
      <div
        aria-hidden
        className="titlebar-drag pointer-events-none absolute inset-x-0 top-0 h-11"
        data-testid="window-drag-strip"
      />
      <TitleBar sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} fullScreen={fullScreen} />
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && <Sidebar onCollapse={collapseSidebar} />}
        {/* Beim Ziehen zugeklappt steht die Seite schon so wie nach dem Loslassen */}
        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col [[data-collapsed]+&]:[--bar-start:var(--bar-start-collapsed)] ${
            fullScreen ? BAR_START_COLLAPSED_FULL_SCREEN : BAR_START_COLLAPSED_WINDOW
          } ${sidebarOpen ? '[--bar-start:24px]' : '[--bar-start:var(--bar-start-collapsed)]'}`}
        >
          <SidebarCollapsedContext.Provider value={!sidebarOpen}>
            <ShellNoticesContext.Provider value={notices}>
              <PageScroll
                key={entryId}
                entryId={entryId}
                anchorId={anchorId}
                positions={scrollPositions.current}
                onAnchorConsumed={consumeAnchor}
              >
                <RouteView />
              </PageScroll>
            </ShellNoticesContext.Provider>
          </SidebarCollapsedContext.Provider>
        </div>
      </div>
      {/* Suchfenster (#209) — ⌘K, Seitenleiste, Rücksprung aus einem Treffer */}
      <SearchHost />
      {/* Auf der Seite suchen — ⌘F */}
      <FindHost />
      {/* Einstellungen — ⌘,, Seitenleiste, Tray */}
      <SettingsHost />
      <WhatsNewDialog ready={startupHintsHandled} />
    </div>
  )
}
