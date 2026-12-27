import { useEffect, useState } from 'react'
import { MessageSquare, Settings } from 'lucide-react'
import { useShellHints } from '../../hooks/useShellHints'
import { openSettings } from '../../stores/settingsWindow'
import { ReconcileDot } from './ShellHints'
import SidebarUpdateCard from './SidebarUpdateCard'

const ENTRY =
  'flex min-w-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-[18px] text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/**
 * Fuss der Seitenleiste: darüber die Update-Karte (#164 AK 5, #167), dann
 * Einstellungen (mit Hinweispunkt nach einer automatischen Modell-Anpassung,
 * #84), «Feedback senden» und die Versionsnummer.
 */
export default function SidebarFooter(): React.JSX.Element {
  const { reconcilePending } = useShellHints()
  const [appVersion, setAppVersion] = useState<string | null>(null)

  useEffect(() => {
    window.api.system
      .aboutInfo()
      .then((info) => setAppVersion(info.version))
      .catch(() => {})
  }, [])

  return (
    <>
      <SidebarUpdateCard />
      <div className="mt-2 flex flex-col gap-0.5 border-t border-border pt-2">
        <button
          type="button"
          onClick={() => openSettings()}
          aria-haspopup="dialog"
          className={ENTRY}
        >
          <span className="relative inline-flex">
            <Settings className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            {/* Issue #84 — automatische Anpassung noch nicht gesehen; Settings → Modelle räumt ihn */}
            {reconcilePending && <ReconcileDot />}
          </span>
          Einstellungen
        </button>

        <div className="flex min-w-0 items-center justify-between gap-2 pr-2.5">
          <button
            type="button"
            onClick={() => openSettings('feedback')}
            aria-haspopup="dialog"
            className={ENTRY}
          >
            <MessageSquare className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
            Feedback senden
          </button>
          <span className="shrink-0 text-xs text-text-tertiary">v{appVersion ?? '…'}</span>
        </div>
      </div>
    </>
  )
}
