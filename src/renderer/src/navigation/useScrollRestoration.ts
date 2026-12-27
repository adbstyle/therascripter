import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { UIEvent } from 'react'

/**
 * Der einzige Scroll-Container der Shell (`PageScroll`) teilt hierüber mit,
 * zu welchem Verlaufseintrag die Seite gehört und wo sie zuletzt stand.
 */
export interface PageScrollInfo {
  entryId: number
  anchorId: string | undefined
  /** Der Scroll-Container; null bis er gemountet ist. */
  element: HTMLElement | null
  /** Letzte Scroll-Position je Verlaufseintrag. */
  positions: Map<number, number>
  /** Der Anker gilt einmal: danach zählt nur noch die gemerkte Position. */
  onAnchorConsumed?: (entryId: number) => void
}

export const PageScrollContext = createContext<PageScrollInfo | null>(null)

/**
 * Stellt die Scroll-Position einer Seite wieder her, sobald ihre Daten
 * geladen sind (`ready`), und holt die Karte, von der aus weiternavigiert
 * wurde (`anchorId`), sichtbar und hervorgehoben zurück — «seine Stelle
 * wiederfinden» nach dem Schliessen einer Sitzung (#205 AK 16).
 *
 * Läuft einmal pro Besuch: `PageScroll` wird pro Verlaufseintrag neu
 * gemountet und damit auch die Seite, die diesen Hook aufruft.
 */
export function useScrollRestoration(ready: boolean): void {
  const info = useContext(PageScrollContext)
  const done = useRef(false)

  useLayoutEffect(() => {
    if (!info || !ready || done.current) return
    const container = info.element
    if (!container) return
    done.current = true

    const saved = info.positions.get(info.entryId)
    if (saved !== undefined) container.scrollTop = saved

    if (!info.anchorId) return
    info.onAnchorConsumed?.(info.entryId)
    // Sitzungskarten tragen `data-session-id`, andere Zeilen (Dossiers) `data-anchor-id`
    const card = Array.from(
      container.querySelectorAll<HTMLElement>('[data-session-id], [data-anchor-id]')
    ).find((el) => (el.dataset.sessionId ?? el.dataset.anchorId) === info.anchorId)
    if (!card) return
    if (!isFullyVisible(card, container)) {
      card.scrollIntoView({ block: 'center', behavior: 'instant' })
    }
    card.classList.add('session-highlight')
    card.addEventListener('animationend', () => card.classList.remove('session-highlight'), {
      once: true
    })
  }, [info, ready])
}

/**
 * Für eine Seite, die nicht in `PageScroll`, sondern in einem eigenen Bereich
 * scrollt (Notiz): merkt und stellt dessen Position je Verlaufseintrag her.
 * Die Rückgabe gehört an diesen Bereich; er wird mit seinem Inhalt gemountet.
 */
export function useOwnScrollRestoration(): {
  ref: (element: HTMLElement | null) => void
  onScroll: (event: UIEvent<HTMLElement>) => void
} {
  const info = useContext(PageScrollContext)
  const [element, setElement] = useState<HTMLElement | null>(null)
  const done = useRef(false)

  useLayoutEffect(() => {
    if (!info || !element || done.current) return
    done.current = true
    const saved = info.positions.get(info.entryId)
    if (saved !== undefined) element.scrollTop = saved
  }, [info, element])

  return {
    ref: setElement,
    onScroll: (event) => info?.positions.set(info.entryId, event.currentTarget.scrollTop)
  }
}

/** Entfernt gemerkte Positionen von Einträgen, die nicht mehr im Verlauf sind. */
export function pruneScrollPositions(positions: Map<number, number>, liveIds: number[]): void {
  const live = new Set(liveIds)
  for (const id of [...positions.keys()]) {
    if (!live.has(id)) positions.delete(id)
  }
}

/** Höhe der klebenden Überschriften («Heute», Monat): so viel ist oben verdeckt. */
const STICKY_HEADING_PX = 32

function isFullyVisible(el: HTMLElement, container: HTMLElement): boolean {
  const box = el.getBoundingClientRect()
  const view = container.getBoundingClientRect()
  return box.top >= view.top + STICKY_HEADING_PX && box.bottom <= view.bottom
}
