import { useEffect, useRef, useState } from 'react'
import TitleBar from './TitleBar'
import Sidebar from './Sidebar'
import RouteView from './RouteView'
import { SearchHost } from '../search/SearchHost'
import { SettingsHost } from '../settings/SettingsHost'
import { WhatsNewDialog } from '../whatsnew/WhatsNewDialog'
import { PageScroll } from './PageScroll'
import MicrophoneBanner from '../MicrophoneBanner'
import ToolsBlockedBanner from '../ToolsBlockedBanner'
import { useNavigation } from '../../navigation/navigation'
import { useRecordingState } from '../../contexts/recording'
import { useToolHealth } from '../../hooks/useToolHealth'
import { useSidebarOpen } from '../../hooks/useSidebarOpen'
import { useRememberOpenedRoute } from '../../hooks/useRememberOpenedRoute'
import { useAiRequestNavigation } from '../../hooks/useAiRequestNavigation'
import { pruneScrollPositions } from '../../navigation/useScrollRestoration'

/**
 * App-Shell (Epic #192): Seitenleiste und Inhaltsspalte. Bei offener
 * Seitenleiste liegt die Kopfzeile nur über ihr und die Inhaltsspalte beginnt am
 * oberen Fensterrand; eingeklappt steht sie als Zeile über der ganzen Breite.
 * Die Inhaltsspalte trägt die Hinweise und den einzigen Scroll-Container. Jedes
 * Glied der Flex-Kette bis zum Scroll-Container braucht `min-h-0`, sonst wächst der
 * Inhalt über das Fenster hinaus, statt zu scrollen.
 */
export default function AppShell(): React.JSX.Element {
  const { entryId, anchorId, entryIds, consumeAnchor } = useNavigation()
  const { isRecording, isStarting, microphone } = useRecordingState()
  const toolHealth = useToolHealth()
  const { sidebarOpen, toggleSidebar } = useSidebarOpen()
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

  return (
    <div className="relative flex h-screen flex-col bg-surface-0">
      {/* Zieht das Fenster über der Inhaltsspalte; 16 px, so viel Abstand haben die
          Seitenköpfe mindestens über ihren Knöpfen. Muss im DOM vor allem anderen
          stehen: macOS schneidet Löcher nur mit späteren `no-drag`-Elementen,
          z-index zählt nicht */}
      {sidebarOpen && (
        <div
          aria-hidden
          className="titlebar-drag pointer-events-none absolute inset-x-0 top-0 h-4"
          data-testid="window-drag-strip"
        />
      )}
      <TitleBar sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} />
      <div className="flex min-h-0 flex-1">
        {sidebarOpen && <Sidebar onCollapse={collapseSidebar} />}
        {/* pt-11: beim Ziehen zugeklappt steht die Seite schon so wie nach dem Loslassen */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col [[data-collapsed]+&]:pt-11">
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

          <PageScroll
            key={entryId}
            entryId={entryId}
            anchorId={anchorId}
            positions={scrollPositions.current}
            onAnchorConsumed={consumeAnchor}
          >
            <RouteView />
          </PageScroll>
        </div>
      </div>
      {/* Suchfenster (#209) — ⌘K, Seitenleiste, Rücksprung aus einem Treffer */}
      <SearchHost />
      {/* Einstellungen — ⌘,, Seitenleiste, Tray */}
      <SettingsHost />
      <WhatsNewDialog ready={startupHintsHandled} />
    </div>
  )
}
