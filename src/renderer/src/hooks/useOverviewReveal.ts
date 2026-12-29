import { useLayoutEffect } from 'react'
import {
  clearNarrowing,
  consumeReveal,
  revealStore,
  useOverviewStore,
  type OverviewName
} from '../stores/overviews'

/**
 * Löst `requestReveal` einer Übersicht ein, sobald die Objekte geladen sind.
 * `true`: die Eingrenzung verbirgt eines davon und gilt schon in diesem
 * Durchgang nicht mehr (vor dem Anker der Scroll-Position); danach ist sie im
 * Speicher aufgehoben und der ganze Wunsch erledigt. Noch nicht Geladenes
 * bleibt vorgemerkt. `waits`: noch nicht entscheiden (laufende Aufnahme).
 */
export function useOverviewReveal<T extends { id: string }>(
  overview: OverviewName,
  items: readonly T[],
  matches: (item: T) => boolean,
  waits?: (item: T) => boolean
): boolean {
  const pending = useOverviewStore(revealStore)[overview]
  const wanted = new Set(pending)
  const found = pending ? items.filter((item) => wanted.has(item.id) && !waits?.(item)) : []
  const hidden = found.some((item) => !matches(item))
  const foundIds = found.map((item) => item.id).join(' ')
  useLayoutEffect(() => {
    if (!pending || !foundIds) return
    if (hidden) clearNarrowing(overview)
    consumeReveal(overview, hidden ? pending : foundIds.split(' '))
  }, [overview, pending, foundIds, hidden])
  return hidden
}
