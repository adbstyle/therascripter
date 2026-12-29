import { useRef } from 'react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { Search, X } from 'lucide-react'
import { tooltip } from '../tooltip/tooltip'

interface OverviewBarProps<T extends string> {
  /** Ohne Bestand (leer, Laden, Fehler) bleibt nur `add`. */
  controls?: {
    tabs: { value: T; label: string }[]
    tabsLabel: string
    tab: T
    onTab: (tab: T) => void
    query: string
    onQuery: (query: string) => void
    searchLabel: string
    filter: ReactNode
    /** Für Seiten, deren Zeilen sich mit ↑/↓ wählen lassen. */
    inputRef?: RefObject<HTMLInputElement | null>
    onArrowDown?: () => void
  }
  add: ReactNode
}

/** Leiste einer Übersicht: Hauptauswahl links; Suche, Filter und «+» rechts. */
export function OverviewBar<T extends string>({
  controls,
  add
}: OverviewBarProps<T>): React.JSX.Element {
  const ownRef = useRef<HTMLInputElement>(null)
  const inputRef = controls?.inputRef ?? ownRef

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape' && controls && controls.query !== '') {
      event.preventDefault()
      event.stopPropagation()
      controls.onQuery('')
    }
    if (event.key === 'ArrowDown' && controls?.onArrowDown) {
      event.preventDefault()
      controls.onArrowDown()
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
      {controls && (
        <div role="group" aria-label={controls.tabsLabel} className="titlebar-no-drag flex gap-1">
          {controls.tabs.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={controls.tab === value}
              onClick={() => controls.onTab(value)}
              className={`h-8 rounded-lg border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                controls.tab === value
                  ? 'border-border-strong bg-surface-2 font-semibold text-text-primary'
                  : 'border-transparent text-text-secondary hover:bg-surface-2 hover:text-text-primary'
              }`}
            >
              <span className="weight-stable" data-label={label}>
                {label}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-1.5">
        {controls && (
          <>
            <div className="titlebar-no-drag flex h-8 w-[230px] min-w-[190px] items-center gap-2 rounded-lg border border-border-strong bg-surface-0 pl-2.5 pr-1 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30">
              <Search
                className="h-4 w-4 shrink-0 text-text-tertiary"
                strokeWidth={1.75}
                aria-hidden
              />
              <input
                ref={inputRef}
                type="text"
                aria-label={controls.searchLabel}
                placeholder={controls.searchLabel}
                value={controls.query}
                onChange={(e) => controls.onQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none"
              />
              {controls.query !== '' && (
                <button
                  type="button"
                  aria-label="Suchbegriff löschen"
                  {...tooltip('Suchbegriff löschen')}
                  onClick={() => {
                    controls.onQuery('')
                    inputRef.current?.focus()
                  }}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-tertiary hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                </button>
              )}
            </div>
            {controls.filter}
          </>
        )}
        {add}
      </div>
    </div>
  )
}
