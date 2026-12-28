import { useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { PageScrollContext, type PageScrollInfo } from '../../navigation/useScrollRestoration'

interface PageScrollProps {
  entryId: number
  anchorId: string | undefined
  /** Scroll-Positionen aller Verlaufseinträge; lebt ausserhalb, weil PageScroll pro Eintrag neu gemountet wird. */
  positions: Map<number, number>
  onAnchorConsumed?: (entryId: number) => void
  children: ReactNode
}

/**
 * Der einzige Scroll-Container der Shell (Epic #192). Merkt sich die Position
 * je Verlaufseintrag, damit ‹ und Esc an dieselbe Stelle zurückführen.
 * Seiten mit eigenem Scrollbereich (Editor) füllen ihn über die
 * `min-h-0`-Flex-Kette und scrollen intern.
 * `relative`: absolut positionierte Inhalte (auch `sr-only`) ohne näheren
 * Bezug scrollen mit der Seite statt das Fenster zu verlängern.
 */
export function PageScroll({
  entryId,
  anchorId,
  positions,
  onAnchorConsumed,
  children
}: PageScrollProps): React.JSX.Element {
  // State statt Ref: die Seite stellt ihre Position im Layout-Effekt her, der
  // vor dem Anhängen der Eltern-Ref läuft — mit dem Element im State läuft er
  // noch vor dem ersten Zeichnen ein zweites Mal, jetzt mit Container.
  const [element, setElement] = useState<HTMLElement | null>(null)
  const info = useMemo<PageScrollInfo>(
    () => ({ entryId, anchorId, element, positions, onAnchorConsumed }),
    [entryId, anchorId, element, positions, onAnchorConsumed]
  )

  return (
    <PageScrollContext.Provider value={info}>
      <main
        ref={setElement}
        data-testid="page-scroll"
        data-page-root
        onScroll={(e) => positions.set(entryId, e.currentTarget.scrollTop)}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {children}
      </main>
    </PageScrollContext.Provider>
  )
}

/**
 * Eine Seite mit rechter Seitenleiste (#290) scrollt ihren Inhalt in diesem
 * Bereich statt im Container der Shell, damit die Leiste stehen bleibt. Er
 * übernimmt dessen Rolle: Position je Verlaufseintrag und Anker gelten hier.
 */
export function NestedPageScroll({
  className,
  children
}: {
  className: string
  children: ReactNode
}): React.JSX.Element {
  const outer = useContext(PageScrollContext)
  const [element, setElement] = useState<HTMLElement | null>(null)
  const info = useMemo(() => (outer ? { ...outer, element } : null), [outer, element])

  return (
    <PageScrollContext.Provider value={info}>
      <div
        ref={setElement}
        data-testid="page-content-scroll"
        onScroll={(e) => outer?.positions.set(outer.entryId, e.currentTarget.scrollTop)}
        className={`relative min-h-0 overflow-y-auto ${className}`}
      >
        {children}
      </div>
    </PageScrollContext.Provider>
  )
}
