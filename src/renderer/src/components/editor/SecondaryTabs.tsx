import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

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

/**
 * Material 3 Secondary Tabs primitive — WAI-ARIA tabs pattern with roving
 * tabindex and ArrowLeft/Right + Home/End navigation.
 *
 * Tabs are left aligned at their natural width; names are never shortened.
 * When labels collectively exceed the strip width, the strip becomes
 * horizontally scrollable. Selecting a tab scrolls the strip just far enough
 * to show it completely.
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

  useLayoutEffect(() => {
    const measure = (): void => {
      const el = tabRefs.current[activeIndex]
      if (!el) return
      setIndicator({ left: el.offsetLeft, width: el.offsetWidth })
    }

    measure()

    // Angeschnittenen aktiven Tab ganz zeigen. Nicht in measure(), sonst machte
    // jede Grössenänderung das eigene Scrollen rückgängig.
    const strip = stripRef.current
    const el = tabRefs.current[activeIndex]
    if (strip && el) {
      const right = el.offsetLeft + el.offsetWidth
      if (el.offsetLeft < strip.scrollLeft) {
        strip.scrollLeft = el.offsetLeft
      } else if (right > strip.scrollLeft + strip.clientWidth) {
        strip.scrollLeft = right - strip.clientWidth
      }
    }

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    tabRefs.current.forEach((el) => {
      if (el) observer.observe(el)
    })
    return () => observer.disconnect()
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
    <div
      ref={stripRef}
      role="tablist"
      aria-label={ariaLabel}
      className="relative flex h-12 shrink-0 items-stretch overflow-x-auto border-b border-border"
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
  )
}
