import { useCallback, useEffect, useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'

interface ConsentBannerProps {
  /**
   * Feuert beim Wegklicken. Der RecordingContext merkt sich das pro Aufnahme —
   * die Sitzungsliste (und damit dieser Banner) wird bei jedem Seitenwechsel
   * neu gemountet, lokaler State allein würde den Banner also bei jeder
   * Rückkehr zur Liste erneut zeigen.
   */
  onDismiss?: () => void
}

export function ConsentBanner({ onDismiss }: ConsentBannerProps): React.JSX.Element | null {
  const [visible, setVisible] = useState(false)
  const [dontShowAgain, setDontShowAgain] = useState(false)

  useEffect(() => {
    window.api.settings.get('consentReminderShown').then((shown) => {
      if (!shown) setVisible(true)
    })
  }, [])

  const dismiss = useCallback(() => {
    setVisible(false)
    if (dontShowAgain) {
      window.api.settings.set('consentReminderShown', true)
    }
    onDismiss?.()
  }, [dontShowAgain, onDismiss])

  if (!visible) return null

  return (
    <div className="rounded-lg border border-consent-border bg-consent-bg px-4 py-3">
      <div className="flex items-start gap-3">
        <TriangleAlert
          className="mt-0.5 h-4 w-4 shrink-0 text-consent-icon"
          strokeWidth={2}
          aria-hidden
        />
        <div className="flex-1">
          <p className="text-sm text-consent-text">
            Hat die aufgenommene Person der Aufnahme zugestimmt? (StGB&nbsp;Art.&nbsp;179bis)
          </p>
          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              className="titlebar-no-drag h-4 w-4 rounded border-border-strong"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            <span className="text-xs text-consent-text-secondary">Nicht mehr anzeigen</span>
          </label>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="titlebar-no-drag rounded p-1 text-consent-text-secondary transition-colors hover:text-consent-text"
          aria-label="Hinweis schliessen"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}
