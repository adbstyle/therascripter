import { useContext, useEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { PageScrollContext, useScrollRestoration } from '../../navigation/useScrollRestoration'
import { NestedPageScroll } from '../shell/PageScroll'
import { CollapsedUpdateChip } from '../shell/PageBar'
import { ShellNoticesContext, SidebarCollapsedContext } from '../shell/shellBarContext'

/** Höhe der klebenden Leiste: so viel ist oben verdeckt. */
const STICKY_BAR_PX = 49

const COLUMN = 'mx-auto w-full max-w-[860px]'
// Eingeklappt Platz für die Fensterknöpfe, ohne im breiten Fenster etwas zu verschieben
const CLEAR_WINDOW_BUTTONS =
  'pr-6 pl-[max(24px,calc(var(--bar-start,24px)_-_max(0px,(100%_-_860px)/2)))]'

interface OverviewPageProps {
  title: string
  /** Anzahl aller Objekte; undefined, solange unbekannt. */
  total?: number
  bar: ReactNode
  /** Die Daten sind geladen: Scroll-Position und Anker herstellen. */
  ready: boolean
  /** Ziehen und Ablegen auf die ganze Seite. */
  drop?: { text: string; onDrop: (files: File[]) => void }
  children: ReactNode
}

/**
 * Gerüst der Übersichten: Titelzeile (scrollt weg), Hinweise der Shell,
 * klebende Leiste, Inhalt. `isolate`: die Kopfzeile der Shell liegt immer über
 * der Leiste. Dialoge der Seite gehören ausserhalb dieses Gerüsts.
 */
export function OverviewPage({
  title,
  total,
  bar,
  ready,
  drop,
  children
}: OverviewPageProps): React.JSX.Element {
  const notices = useContext(ShellNoticesContext)
  const collapsed = useContext(SidebarCollapsedContext)
  const [isDragOver, setIsDragOver] = useState(false)

  const dragHandlers = drop && {
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      setIsDragOver(true)
    },
    onDragLeave: (event: DragEvent) => {
      event.preventDefault()
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsDragOver(false)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      setIsDragOver(false)
      drop.onDrop(Array.from(event.dataTransfer.files))
    }
  }

  return (
    <div className="relative isolate flex min-h-0 flex-1 flex-col" {...dragHandlers}>
      <NestedPageScroll className="flex flex-1 flex-col">
        <Restore ready={ready} />
        <div
          data-testid="page-bar"
          className={`flex h-11 shrink-0 items-center gap-2 ${COLUMN} ${CLEAR_WINDOW_BUTTONS}`}
        >
          <h1 className="truncate text-base font-semibold text-text-primary">{title}</h1>
          {total !== undefined && <span className="text-xs text-text-tertiary">{total}</span>}
          {collapsed && (
            <div className="ml-auto">
              <CollapsedUpdateChip />
            </div>
          )}
        </div>
        {notices && <div className="titlebar-no-drag shrink-0">{notices}</div>}
        <StickyBar>{bar}</StickyBar>
        <div className={`flex flex-1 flex-col px-6 pb-6 ${COLUMN}`}>{children}</div>
      </NestedPageScroll>
      {drop && isDragOver && (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary-light/80">
          <p className="text-center text-base font-semibold text-primary">{drop.text}</p>
        </div>
      )}
    </div>
  )
}

/** Muss innerhalb des Scrollbereichs laufen, sonst träfe er den der Shell. */
function Restore({ ready }: { ready: boolean }): null {
  useScrollRestoration(ready, { stickyTop: STICKY_BAR_PX })
  return null
}

/** Die untere Linie erscheint erst, wenn die Leiste klebt. */
function StickyBar({ children }: { children: ReactNode }): React.JSX.Element {
  const scroll = useContext(PageScrollContext)?.element ?? null
  const sentinel = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)

  useEffect(() => {
    if (!sentinel.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), {
      root: scroll
    })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [scroll])

  return (
    <>
      <div ref={sentinel} aria-hidden className="h-px shrink-0" />
      <div
        data-stuck={stuck || undefined}
        className={`sticky top-0 z-20 -mt-px shrink-0 border-b bg-surface-0 py-2 ${
          stuck ? 'border-border' : 'border-transparent'
        }`}
      >
        <div className={`${COLUMN} ${CLEAR_WINDOW_BUTTONS}`}>{children}</div>
      </div>
    </>
  )
}
