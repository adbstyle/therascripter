import { useEffect, useRef } from 'react'
import { isOtherDialogOpen } from '../navigation/navigation'
import { pruneAiRequestDrafts } from '../stores/aiRequestDrafts'
import { openSettings } from '../stores/settingsWindow'
import { useAiOverview } from './useAiOverview'

/**
 * Eine Anfrage einer KI-Anwendung führt zu Einstellungen → KI-Verbindungen
 * (#260 AK 2, PC 5) — auch eine, die beim Start schon offen ist. Jedes Anfragen
 * führt einmal hin; wer danach weggeht, bleibt weg, bis die KI-Anwendung wieder
 * fragt. Ein offener Dialog wird nicht übersprungen, sondern abgewartet; im
 * offenen Einstellungsfenster wechselt nur der Bereich.
 */
export function useAiRequestNavigation(): void {
  const { data } = useAiOverview()
  const seen = useRef(new Set<string>())
  const asked = data?.requests.map((r) => `${r.id}@${r.requestedAt}`).join(',') ?? ''

  useEffect(() => {
    if (data) pruneAiRequestDrafts(data.requests.map((r) => r.id))
  }, [data])

  useEffect(() => {
    const fresh = asked.split(',').filter((key) => key !== '' && !seen.current.has(key))
    if (fresh.length === 0) return

    const show = (): void => {
      for (const key of fresh) seen.current.add(key)
      openSettings('ki')
    }
    if (!isOtherDialogOpen()) {
      show()
      return
    }
    const observer = new MutationObserver(() => {
      if (isOtherDialogOpen()) return
      observer.disconnect()
      show()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [asked])
}
