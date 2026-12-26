import { useEffect, useRef } from 'react'
import { isModalDialogOpen, useNavigation } from '../navigation/navigation'
import { pruneAiRequestDrafts } from '../stores/aiRequestDrafts'
import { useAiOverview } from './useAiOverview'

/**
 * Eine Anfrage einer KI-Anwendung führt zu Einstellungen → KI-Verbindungen
 * (#260 AK 2, PC 5) — auch eine, die beim Start schon offen ist. Jedes Anfragen
 * führt einmal hin; wer danach weggeht, bleibt weg, bis die KI-Anwendung wieder
 * fragt. Ein offener Dialog wird nicht übersprungen, sondern abgewartet.
 */
export function useAiRequestNavigation(): void {
  const { route, navigate } = useNavigation()
  const { data } = useAiOverview()
  const seen = useRef(new Set<string>())
  const onPage = useRef(false)
  onPage.current = route.kind === 'settings' && route.subpage === 'ki'
  const asked = data?.requests.map((r) => `${r.id}@${r.requestedAt}`).join(',') ?? ''

  useEffect(() => {
    if (data) pruneAiRequestDrafts(data.requests.map((r) => r.id))
  }, [data])

  useEffect(() => {
    const fresh = asked.split(',').filter((key) => key !== '' && !seen.current.has(key))
    if (fresh.length === 0) return

    const show = (): void => {
      for (const key of fresh) seen.current.add(key)
      // Schon dort: `navigate` würde nur den Fokus aus dem Namensfeld nehmen
      if (!onPage.current) navigate({ kind: 'settings', subpage: 'ki' })
    }
    if (!isModalDialogOpen()) {
      show()
      return
    }
    const observer = new MutationObserver(() => {
      if (isModalDialogOpen()) return
      observer.disconnect()
      show()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [asked, navigate])
}
