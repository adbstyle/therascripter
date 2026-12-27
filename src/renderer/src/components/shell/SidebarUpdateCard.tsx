import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useRecordingState } from '../../contexts/recording'
import { useAppUpdate } from '../../hooks/useAppUpdate'
import { openSettings } from '../../stores/settingsWindow'
import type { AppUpdateState } from '../../../../shared/types/AppUpdate'

interface Card {
  title: string
  text?: string
  /** Ohne Klick: die Karte ist nur Anzeige (`aria-disabled`). */
  onClick?: () => void
}

/**
 * Update-Karte über dem Fuss der Seitenleiste (#164, #167): installiert ein
 * bereitliegendes Update direkt, sonst — auch nach einer gescheiterten
 * Installation — führt sie zu Einstellungen → Updates.
 * Ein Hintergrund-Download bleibt unsichtbar (`needsAttention`).
 */
export default function SidebarUpdateCard(): React.JSX.Element | null {
  const { state, needsAttention, install } = useAppUpdate()
  const { isRecording, isStarting } = useRecordingState()
  const [restarting, setRestarting] = useState(false)

  if (!state || !needsAttention) return null

  async function installNow(): Promise<void> {
    // Vorgemerkt oder nicht mehr bereit: der Zustand kommt über onState
    const result = await install()
    if (result?.status === 'installing') setRestarting(true)
  }

  const card = describeCard(state, {
    recording: isRecording || isStarting,
    restarting,
    install: () => void installNow()
  })

  return (
    <button
      type="button"
      onClick={card.onClick}
      aria-disabled={card.onClick ? undefined : true}
      className={`flex w-full shrink-0 items-center gap-2.5 rounded-[10px] border border-border-strong bg-surface-0 px-3 py-2 text-left shadow-[0_1px_3px_rgba(0,0,0,0.10)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        card.onClick ? 'hover:bg-surface-2' : 'cursor-default'
      }`}
    >
      <RefreshCw className="h-4 w-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden />
      <span className="block min-w-0">
        <span className="block text-[13px] font-semibold leading-[18px] text-text-primary">
          {card.title}
        </span>{' '}
        {card.text && (
          <span className="block text-xs leading-4 text-text-secondary">{card.text}</span>
        )}
      </span>
    </button>
  )
}

function describeCard(
  state: AppUpdateState,
  {
    recording,
    restarting,
    install
  }: { recording: boolean; restarting: boolean; install: () => void }
): Card {
  if (state.phase !== 'ready') {
    const version = state.version ?? state.manualVersion
    return {
      title: 'Update verfügbar',
      text: version ? `Version ${version} ansehen` : 'Modell-Update ansehen',
      onClick: () => openSettings('updates')
    }
  }
  if (restarting) return { title: 'Wird neu gestartet …' }
  if (state.installPending) {
    return { title: 'Update vorgemerkt', text: 'Startet neu, sobald nichts mehr läuft' }
  }
  // Eine gescheiterte Installation erst zeigen; die Meldung steht unter Updates
  if (state.message) {
    return {
      title: 'Installation nicht gelungen',
      text: 'Ansehen',
      onClick: () => openSettings('updates')
    }
  }
  if (recording) return { title: 'Update bereit', text: 'Nach der Aufnahme möglich' }
  const what = state.version ? `Version ${state.version}` : 'Modell-Update'
  return { title: 'Update installieren', text: `${what} · startet neu`, onClick: install }
}
