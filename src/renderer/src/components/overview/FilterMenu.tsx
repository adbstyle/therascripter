import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Check, ChevronRight, ListFilter, Search, X } from 'lucide-react'
import { MAX_RENDERED_ITEMS } from '../common/CheckboxPopover'
import { visibleBounds } from '../../hooks/usePopoverPlacement'
import { matchesWords, queryWords, searchKey } from '../../utils/wordMatch'
import { tooltip } from '../tooltip/tooltip'

export interface FilterOption {
  value: string
  label: string
  /** Steht vor den übrigen, durch eine Linie getrennt («Ohne Dossier»). */
  separate?: boolean
}

export interface FilterGroup {
  id: string
  label: string
  /** Mehrfachwahl mit Kästchen, sonst Einzelwahl mit Häkchen. */
  multiple: boolean
  options: FilterOption[]
  selected: readonly string[]
  onChange: (selected: string[]) => void
  /** Mit Suchfeld oben; Gewählte (Stand beim Öffnen) stehen zuerst. */
  searchLabel?: string
  noMatch?: string
}

export interface FilterSort {
  value: string
  options: FilterOption[]
  onChange: (value: string) => void
}

interface FilterMenuProps {
  /** Ohne Filter heisst der Knopf «Sortieren». */
  groups?: FilterGroup[]
  sort: FilterSort
  /** Alle Filter aufheben (Suchbegriff, Hauptauswahl und Sortierung bleiben). */
  onReset?: () => void
}

const SORT_ID = 'sort'

const MENU = 'rounded-lg border border-border bg-surface-0 p-1 shadow-lg'
const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none'

/**
 * «Filtern und sortieren» einer Übersicht: ein Menü mit einem Untermenü je
 * Filter und für die Sortierung. Das Menü bleibt bei der Wahl offen. Tastatur:
 * ↑/↓ wählen, →/↵ öffnen ein Untermenü, ←/Esc führen zurück, Esc und Tab
 * schliessen.
 */
export function FilterMenu({ groups = [], sort, onReset }: FilterMenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  /** Nach dem Öffnen per Tastatur oder Klick geht der Fokus ins Untermenü. */
  const focusSub = useRef(false)

  const name = groups.length > 0 ? 'Filtern und sortieren' : 'Sortieren'
  const active = groups.filter((group) => group.selected.length > 0).length

  const sortGroup: FilterGroup = {
    id: SORT_ID,
    label: 'Sortieren',
    multiple: false,
    options: sort.options,
    selected: [sort.value],
    onChange: ([value]) => {
      if (value !== undefined) sort.onChange(value)
    }
  }

  function close(): void {
    setOpen(false)
    setSub(null)
  }

  useEffect(() => {
    if (!open) return
    function onMouseDown(event: MouseEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open])

  useEffect(() => {
    if (open) rootRef.current?.querySelector<HTMLElement>('[data-filter-row]')?.focus()
  }, [open])

  useLayoutEffect(() => {
    if (!sub || !focusSub.current) return
    focusSub.current = false
    const menu = rootRef.current?.querySelector('[data-filter-sub]')
    ;(
      menu?.querySelector<HTMLElement>('input') ??
      menu?.querySelector<HTMLElement>('[data-filter-option]')
    )?.focus()
  }, [sub])

  const rowOf = (id: string): HTMLElement | null | undefined =>
    rootRef.current?.querySelector<HTMLElement>(`[data-filter-row="${id}"]`)

  function openSub(id: string, focus: boolean): void {
    // Wechselt das Untermenü unter dem Fokus, geht er an die neue Zeile
    const current = rootRef.current?.querySelector('[data-filter-sub]')
    if (!focus && sub !== id && current?.contains(document.activeElement)) rowOf(id)?.focus()
    if (focus && sub === id) {
      const first = current?.querySelector<HTMLElement>('input, [data-filter-option]')
      first?.focus()
      return
    }
    focusSub.current = focus
    setSub(id)
  }

  function closeSub(): void {
    if (sub) rowOf(sub)?.focus()
    setSub(null)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!open) return
    const target = event.target as HTMLElement
    const submenu = rootRef.current?.querySelector<HTMLElement>('[data-filter-sub]')
    const inSub = submenu?.contains(target) === true
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (inSub) closeSub()
      else {
        triggerRef.current?.focus()
        close()
      }
    } else if (event.key === 'Tab') {
      // Von hier führt Tab weiter, nicht vom entfernten Element aus
      triggerRef.current?.focus()
      close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const scope = inSub ? submenu : rootRef.current
      const items = [
        ...(scope?.querySelectorAll<HTMLElement>(
          inSub ? 'input, [data-filter-option]' : '[data-filter-row]'
        ) ?? [])
      ]
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = items.indexOf(target)
      items[(at + step + items.length) % items.length]?.focus()
    } else if (event.key === 'ArrowRight') {
      const id = target.dataset.filterRow
      if (id && target.getAttribute('aria-haspopup') === 'menu') {
        event.preventDefault()
        openSub(id, true)
      }
    } else if (event.key === 'ArrowLeft' && inSub) {
      // Im Suchfeld bewegt ← zuerst den Cursor
      if (target instanceof HTMLInputElement && target.value !== '') return
      event.preventDefault()
      closeSub()
    }
  }

  function renderRow(group: FilterGroup, value: string): ReactNode {
    const expanded = sub === group.id
    return (
      <div key={group.id} className="relative" onMouseEnter={() => openSub(group.id, false)}>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={expanded}
          data-filter-row={group.id}
          // detail 0: per Tastatur ausgelöst
          onClick={(event) => openSub(group.id, event.detail === 0)}
          className={`${ITEM} ${expanded ? 'bg-surface-2' : ''}`}
        >
          <span className="shrink-0">{group.label}</span>
          <span className="min-w-0 flex-1 truncate text-right text-text-secondary">{value}</span>
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
            strokeWidth={2}
            aria-hidden
          />
        </button>
        {expanded && <SubMenu key={group.id} group={group} />}
      </div>
    )
  }

  const valueOf = (group: FilterGroup): string => {
    if (group.selected.length > 1) return String(group.selected.length)
    return group.options.find((o) => o.value === group.selected[0])?.label ?? ''
  }

  return (
    <div ref={rootRef} className="titlebar-no-drag group/filter relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={name}
        aria-description={active > 0 ? `${active} Filter aktiv` : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        {...tooltip(name)}
        onClick={() => (open ? close() : setOpen(true))}
        className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          active > 0
            ? 'bg-primary-light pl-2.5 pr-7 font-semibold text-primary'
            : 'w-8 justify-center text-text-secondary hover:bg-surface-2 hover:text-text-primary'
        }`}
      >
        <ListFilter className="h-4 w-4" strokeWidth={1.75} aria-hidden />
        {active > 0 && <span>{`${active} Filter`}</span>}
      </button>
      {active > 0 && onReset && (
        <button
          type="button"
          aria-label="Alle Filter löschen"
          {...tooltip('Alle Filter löschen')}
          onClick={() => {
            triggerRef.current?.focus()
            close()
            onReset()
          }}
          className="absolute right-1 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-primary opacity-0 hover:bg-surface-0 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary group-focus-within/filter:opacity-100 group-hover/filter:opacity-100"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </button>
      )}
      {open && (
        <div
          role="menu"
          aria-label={name}
          className={`absolute right-0 top-full z-30 mt-1 w-[250px] ${MENU}`}
        >
          {groups.map((group) => renderRow(group, valueOf(group)))}
          {groups.length > 0 && <div role="separator" className="my-1 border-t border-border" />}
          {renderRow(sortGroup, valueOf(sortGroup))}
          {active > 0 && onReset && (
            <>
              <div role="separator" className="my-1 border-t border-border" />
              <button
                type="button"
                role="menuitem"
                data-filter-row="reset"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  onReset()
                  setSub(null)
                  rootRef.current?.querySelector<HTMLElement>('[data-filter-row]')?.focus()
                }}
                className={ITEM}
              >
                Filter zurücksetzen
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Untermenü links neben seiner Zeile; es rückt in den sichtbaren Bereich. */
function SubMenu({ group }: { group: FilterGroup }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  // Gewählt beim Öffnen: die Liste springt beim Anklicken nicht
  const [pinned] = useState(() => new Set(group.selected))

  useLayoutEffect(() => {
    const el = ref.current
    if (!el?.parentElement) return
    el.style.transform = ''
    const box = el.getBoundingClientRect()
    if (box.width === 0) return
    const bounds = visibleBounds(el.parentElement)
    const dx = Math.max(0, bounds.left + 8 - box.left)
    const dy = Math.min(0, bounds.bottom - 8 - box.bottom)
    if (dx !== 0 || dy !== 0) el.style.transform = `translate(${dx}px, ${dy}px)`
  })

  const words = queryWords(query)
  const found = group.options.filter((o) => matchesWords(searchKey([o.label]), words))
  const searchable = group.searchLabel !== undefined
  const normal = found.filter((o) => !o.separate)
  const first = searchable ? normal.filter((o) => pinned.has(o.value)) : []
  const rest = searchable ? normal.filter((o) => !pinned.has(o.value)) : normal
  const special = found.filter((o) => o.separate)
  const shownRest = rest.slice(0, Math.max(0, MAX_RENDERED_ITEMS - first.length))
  const more = rest.length - shownRest.length

  function toggle(value: string): void {
    const on = group.selected.includes(value)
    if (group.multiple) {
      group.onChange(on ? group.selected.filter((v) => v !== value) : [...group.selected, value])
    } else {
      // Erneuter Klick hebt die Wahl auf (bei der Sortierung wirkungslos)
      group.onChange(on ? [] : [value])
    }
  }

  function renderOption(option: FilterOption): React.JSX.Element {
    const on = group.selected.includes(option.value)
    return (
      <button
        key={option.value}
        type="button"
        role={group.multiple ? 'menuitemcheckbox' : 'menuitemradio'}
        aria-checked={on}
        data-filter-option
        onClick={() => toggle(option.value)}
        className={`${ITEM} !items-start`}
      >
        {group.multiple && (
          <span
            aria-hidden
            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
              on ? 'border-primary-solid bg-primary-solid text-white' : 'border-border-strong'
            }`}
          >
            {on && <Check className="h-3 w-3" strokeWidth={2.5} />}
          </span>
        )}
        <span className="min-w-0 flex-1 break-words">{option.label}</span>
        {!group.multiple && on && (
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden />
        )}
      </button>
    )
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={group.label}
      data-filter-sub
      className={`absolute right-full top-[-5px] z-30 mr-1 w-[230px] ${MENU}`}
    >
      {searchable && (
        <label className="mb-1 flex h-8 items-center gap-2 rounded-md border border-border-strong px-2 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30">
          <Search className="h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={2} aria-hidden />
          <input
            type="text"
            aria-label={group.searchLabel}
            placeholder={group.searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none"
          />
        </label>
      )}
      <div className={searchable ? 'max-h-[304px] overflow-y-auto' : undefined}>
        {first.map(renderOption)}
        {special.map(renderOption)}
        {searchable && shownRest.length > 0 && (first.length > 0 || special.length > 0) && (
          <div role="separator" className="my-1 border-t border-border" />
        )}
        {shownRest.map(renderOption)}
        {more > 0 && (
          <p className="px-2.5 py-1.5 text-xs text-text-tertiary">
            {more} weitere — grenzen Sie die Suche ein.
          </p>
        )}
        {found.length === 0 && group.noMatch && (
          <p className="px-2.5 py-1.5 text-xs text-text-secondary">{group.noMatch}</p>
        )}
      </div>
    </div>
  )
}
