import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { tooltip } from '../tooltip/tooltip'

export interface SecondaryTab<TId extends string> {
  id: TId
  label: string
  badge?: number | null
  /** Warnpunkt mit diesem Text für Screenreader, z. B. «Nicht gespeichert». */
  alert?: string
}

interface SecondaryTabsProps<TId extends string> {
  tabs: readonly SecondaryTab<TId>[]
  activeId: TId
  onChange: (id: TId) => void
  ariaLabel: string
  idPrefix: string
}

interface IndicatorRect {
  left: number
  width: number
}

/** Breite von Pfeil und Verlauf am Rand (w-8); der aktive Tab bleibt davon frei. */
const EDGE = 32

function maxScroll(strip: HTMLElement, tabs: readonly (HTMLElement | null)[]): number {
  const last = tabs.findLast((el) => el !== null)
  return last ? Math.max(0, last.offsetLeft + last.offsetWidth - strip.clientWidth) : 0
}

/**
 * Material 3 Secondary Tabs primitive — WAI-ARIA tabs pattern with roving
 * tabindex and ArrowLeft/Right + Home/End navigation.
 *
 * Tabs are left aligned at their natural width; names are never shortened.
 * When labels collectively exceed the strip width, the strip becomes
 * horizontally scrollable. Each side with more tabs shows a fade with an arrow;
 * the arrows are for the pointer only (keyboard users move along the tabs).
 * Selecting a tab scrolls the strip just far enough to show it completely,
 * clear of the arrows. The fade assumes the side panel's background.
 *
 * The 2px primary-color indicator is positioned by measuring the active
 * tab's actual offset/width — so it tracks correctly for any number of
 * tabs and any label length.
 */
export function SecondaryTabs<TId extends string>({
  tabs,
  activeId,
  onChange,
  ariaLabel,
  idPrefix
}: SecondaryTabsProps<TId>): React.JSX.Element {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const stripRef = useRef<HTMLDivElement>(null)
  const tabCount = tabs.length
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  )
  const [indicator, setIndicator] = useState<IndicatorRect>({ left: 0, width: 0 })
  const [more, setMore] = useState({ left: false, right: false })
  const revealedRef = useRef('')

  const updateMore = (): void => {
    const strip = stripRef.current
    if (!strip) return
    const left = strip.scrollLeft > 1
    const right = strip.scrollLeft < maxScroll(strip, tabRefs.current.slice(0, tabCount)) - 1
    setMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }

  const reveal = (el: HTMLElement): void => {
    const strip = stripRef.current
    if (!strip) return
    const start = el.offsetLeft - EDGE
    const end = el.offsetLeft + el.offsetWidth + EDGE - strip.clientWidth
    const max = maxScroll(strip, tabRefs.current.slice(0, tabCount))
    if (start < strip.scrollLeft) {
      strip.scrollLeft = Math.max(0, start)
    } else if (end > strip.scrollLeft) {
      strip.scrollLeft = Math.min(max, end)
    }
  }

  const scrollToNext = (direction: -1 | 1): void => {
    const strip = stripRef.current
    if (!strip) return
    const tabEls = tabRefs.current.slice(0, tabCount).filter((el) => el !== null)
    const next =
      direction === 1
        ? tabEls.find(
            (el) => el.offsetLeft + el.offsetWidth > strip.scrollLeft + strip.clientWidth - EDGE + 1
          )
        : tabEls.findLast((el) => el.offsetLeft < strip.scrollLeft + EDGE - 1)
    if (next) reveal(next)
    updateMore()
  }

  useLayoutEffect(() => {
    // Den aktiven Tab nur zeigen, wenn sich Wahl oder Masse geändert haben, sonst
    // machte jede Messung das eigene Scrollen rückgängig.
    const measure = (): void => {
      const strip = stripRef.current
      const el = tabRefs.current[activeIndex]
      if (!strip || !el) return
      setIndicator({ left: el.offsetLeft, width: el.offsetWidth })
      const layout = [activeIndex, strip.clientWidth, el.offsetLeft, el.offsetWidth].join(':')
      if (layout !== revealedRef.current) {
        revealedRef.current = layout
        reveal(el)
      }
      updateMore()
    }

    measure()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    if (stripRef.current) observer.observe(stripRef.current)
    tabRefs.current.forEach((el) => {
      if (el) observer.observe(el)
    })
    return () => observer.disconnect()
    // reveal und updateMore lesen nur Refs und tabCount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, tabCount])

  const focusAndActivate = (index: number): void => {
    const next = ((index % tabCount) + tabCount) % tabCount
    tabRefs.current[next]?.focus()
    onChange(tabs[next].id)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault()
        focusAndActivate(index + 1)
        break
      case 'ArrowLeft':
        e.preventDefault()
        focusAndActivate(index - 1)
        break
      case 'Home':
        e.preventDefault()
        focusAndActivate(0)
        break
      case 'End':
        e.preventDefault()
        focusAndActivate(tabCount - 1)
        break
    }
  }

  return (
    <div className="relative shrink-0">
      <div
        ref={stripRef}
        role="tablist"
        aria-label={ariaLabel}
        onScroll={updateMore}
        className="relative flex h-12 items-stretch overflow-x-auto border-b border-border [scrollbar-width:none]"
      >
        {tabs.map((tab, index) => {
          const isActive = tab.id === activeId
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[index] = el
              }}
              role="tab"
              type="button"
              id={`${idPrefix}-tab-${tab.id}`}
              aria-selected={isActive}
              aria-controls={`${idPrefix}-panel-${tab.id}`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onFocus={(e) => {
                // Nur per Tastatur: beim Mausklick verschöbe sich der Tab unter dem Zeiger.
                if (e.currentTarget.matches(':focus-visible')) reveal(e.currentTarget)
              }}
              className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-sm font-semibold transition-colors focus-visible:bg-surface-2 focus-visible:outline-none ${
                isActive
                  ? 'text-text-primary'
                  : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge != null && tab.badge > 0 && (
                <span className="shrink-0 rounded-full bg-surface-3 px-1.5 py-0.5 text-xs font-normal text-text-secondary">
                  {tab.badge}
                </span>
              )}
              {tab.alert && (
                <>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-error-text" aria-hidden />
                  <span className="sr-only">({tab.alert})</span>
                </>
              )}
            </button>
          )
        })}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary transition-[transform,width] duration-[280ms] ease-[cubic-bezier(0.34,1.56,0.64,1)]"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`
          }}
        />
      </div>
      {more.left && <ScrollArrow side="left" onClick={() => scrollToNext(-1)} />}
      {more.right && <ScrollArrow side="right" onClick={() => scrollToNext(1)} />}
    </div>
  )
}

function ScrollArrow({
  side,
  onClick
}: {
  side: 'left' | 'right'
  onClick: () => void
}): React.JSX.Element {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      {...tooltip(side === 'left' ? 'Weitere Tabs links' : 'Weitere Tabs rechts')}
      // Der Fokus bleibt, wo er ist.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`absolute bottom-px top-0 flex w-8 items-center from-surface-1 from-60% to-transparent text-text-secondary hover:text-text-primary ${
        side === 'left'
          ? 'left-0 justify-start bg-linear-to-r'
          : 'right-0 justify-end bg-linear-to-l'
      }`}
    >
      <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
    </button>
  )
}
