import { useSyncExternalStore } from 'react'
import { useNavigation } from '../../navigation/navigation'
import { requestLiveCardFocus } from '../../stores/liveCardFocus'
import { closeSettings } from '../../stores/settingsWindow'
import type { ValueStore } from '../../utils/valueStore'
import { formatTime } from '../../utils/formatTime'

/**
 * Laufende Aufnahme im Kopf des Einstellungsfensters. Als Einzige hier abonniert
 * sie die Dauer, damit das Fenster nicht jede Sekunde neu rendert (#140).
 */
export function SettingsRecordingPill({
  duration
}: {
  duration: ValueStore<number>
}): React.JSX.Element {
  const seconds = useSyncExternalStore(duration.subscribe, duration.get)
  const { route, navigate } = useNavigation()

  const openRecording = (): void => {
    if (route.kind === 'sessions') {
      closeSettings()
      return
    }
    closeSettings('navigate')
    requestLiveCardFocus()
    navigate({ kind: 'sessions' })
  }

  return (
    <button
      type="button"
      onClick={openRecording}
      aria-label="Zur laufenden Aufnahme"
      className="flex h-[30px] shrink-0 items-center gap-2 rounded-full border border-error-border bg-error-bg px-3 text-sm font-medium text-error-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-recording" />
      <span>
        Aufnahme läuft <span className="font-mono">{formatTime(seconds)}</span>
      </span>
      <span className="underline">Zur Aufnahme</span>
    </button>
  )
}
