import { useEffect, useRef } from 'react'
import { isModalDialogOpen, useNavigation } from '../navigation/navigation'
import { useAiOverview } from './useAiOverview'

/**
 * Eine neue Anfrage einer KI-Anwendung führt zu Einstellungen → KI-Verbindungen
 * (#260 AK 2, PC 5) — auch eine, die beim Start schon offen ist. Jede Anfrage
 * führt nur einmal hin; wer danach weggeht, bleibt weg. Ein offener Dialog wird
 * nicht übersprungen, sondern abgewartet.
 */
export function useAiRequestNavigation(): void {
  const { route, navigate } = useNavigation()
  const { data } = useAiOverview()
  const seen = useRef(new Set<string>())
  const onPage = useRef(false)
  onPage.current = route.kind === 'settings' && route.subpage === 'ki'
  const openIds = data?.requests.map((r) => r.id).join(',') ?? ''

  useEffect(() => {
    const fresh = openIds.split(',').filter((id) => id !== '' && !seen.current.has(id))
    if (fresh.length === 0) return

    const show = (): void => {
      for (const id of fresh) seen.current.add(id)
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
  }, [openIds, navigate])
}
