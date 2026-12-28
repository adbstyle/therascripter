import {
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Search } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { usePopoverPlacement } from '../../hooks/usePopoverPlacement'

/** Mehr Zeilen rendert eine Gruppe nicht — die Suche grenzt ein (#205). */
export const MAX_RENDERED_ITEMS = 100

export interface CheckboxPopoverItem {
  id: string
  name: string
  detail?: string
  /** Eindeutig; in der pseudonymisierten Ansicht ohne Klarnamen. */
  accessibleName: string
  icon?: LucideIcon
}

export interface CheckboxPopoverGroup {
  id: string
  title?: string
  items: CheckboxPopoverItem[]
  /** Text, wenn die Gruppe gar keine Einträge hat. */
  empty: ReactNode
}

interface CheckboxPopoverProps {
  heading: string
  searchLabel: string
  groups: CheckboxPopoverGroup[]
  checkedIds: ReadonlySet<string>
  loading: boolean
  /** false = gescheitert; die Meldung dazu zeigt der Aufrufer. */
  onToggle: (id: string, next: boolean) => Promise<boolean>
  announce: (item: CheckboxPopoverItem, next: boolean, ok: boolean) => string
  filter: (items: CheckboxPopoverItem[], query: string) => CheckboxPopoverItem[]
  noMatch: (query: string) => string
  /** Hinweis über «Fertig». */
  footnote?: ReactNode
  /** Schliessen (Esc, «Fertig»); der Aufrufer gibt den Fokus zurück. */
  onClose: () => void
}

interface Override {
  checked: boolean
  pending: boolean
}

/**
 * Popover mit Häkchen und Suche, an der Stelle des Auslösers — kein Modal.
 * Jedes Häkchen wirkt sofort und wartet auf die Antwort; bis dahin ist die
 * Zeile als «wird gespeichert» markiert. Scheitert es, springt das Häkchen auf
 * den vorherigen Stand zurück.
 *
 * Angehakte Einträge stehen oben (Stand beim Öffnen, damit die Liste beim
 * Anklicken nicht springt).
 */
export function CheckboxPopover({
  heading,
  searchLabel,
  groups,
  checkedIds,
  loading,
  onToggle,
  announce,
  filter,
  noMatch,
  footnote,
  onClose
}: CheckboxPopoverProps): React.JSX.Element {
  const headingId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [overrides, setOverrides] = useState<Map<string, Override>>(() => new Map())
  // Ansage für Screenreader: was ein Häkchen bewirkt hat (Sichtprüfung)
  const [announcement, setAnnouncement] = useState('')
  // Angehakt beim Öffnen bzw. beim ersten Laden
  const pinnedRef = useRef<ReadonlySet<string>>(checkedIds)
  if (loading) pinnedRef.current = checkedIds

  // Erst nach dem ersten Laden sichtbar: vorher wäre das Popover niedrig,
  // öffnete unten und spränge nach dem Laden nach oben (Review #231).
  // Die Seite wird im selben Layout-Durchgang gemessen, in dem es erscheint.
  const ready = !loading

  // Fokus in die Suche, sobald das Popover sichtbar ist (verborgene Elemente
  // nehmen keinen Fokus). Layout-Effekt: im selben Commit, in dem es sichtbar
  // wird — ein passiver Effekt liesse den Fokus bis zur nächsten Aufgabe auf <body>.
  useLayoutEffect(() => {
    if (ready) inputRef.current?.focus()
  }, [ready])

  // Bestätigte Änderungen bleiben sichtbar, bis die Liste sie selbst zeigt
  useEffect(() => {
    setOverrides((prev) => {
      let changed = false
      const next = new Map(prev)
      for (const [id, override] of prev) {
        if (!override.pending && override.checked === checkedIds.has(id)) {
          next.delete(id)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [checkedIds])

  const shown = useMemo(
    () =>
      groups.map((group) => {
        const filtered = filter(group.items, deferredQuery)
        const pinned = pinnedRef.current
        const visible = [
          ...filtered.filter((item) => pinned.has(item.id)),
          ...filtered.filter((item) => !pinned.has(item.id))
        ]
        return {
          group,
          rendered: visible.slice(0, MAX_RENDERED_ITEMS),
          more: Math.max(0, visible.length - MAX_RENDERED_ITEMS)
        }
      }),
    [groups, filter, deferredQuery]
  )

  // Am unteren Fensterrand nach oben klappen, horizontal im Fenster bleiben (Sichtprüfung)
  const popoverRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const placement = usePopoverPlacement(
    popoverRef,
    listRef,
    `${loading}:${shown.map((s) => `${s.group.items.length}/${s.rendered.length}`).join(':')}`
  )

  function isChecked(id: string): boolean {
    return overrides.get(id)?.checked ?? checkedIds.has(id)
  }

  async function toggle(item: CheckboxPopoverItem): Promise<void> {
    const id = item.id
    if (overrides.get(id)?.pending) return
    const next = !isChecked(id)
    setOverrides((prev) => new Map(prev).set(id, { checked: next, pending: true }))
    let ok = false
    try {
      ok = await onToggle(id, next)
    } catch {
      ok = false
    }
    setOverrides((prev) => {
      const map = new Map(prev)
      if (ok) map.set(id, { checked: next, pending: false })
      else map.delete(id)
      return map
    })
    setAnnouncement(announce(item, next, ok))
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation()
      event.preventDefault()
      onClose()
    }
  }

  const trimmedQuery = query.trim()

  function renderRow(item: CheckboxPopoverItem): React.JSX.Element {
    const pending = overrides.get(item.id)?.pending === true
    const Icon = item.icon
    return (
      <li key={item.id}>
        <label
          className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-surface-1"
          aria-busy={pending || undefined}
        >
          <input
            type="checkbox"
            aria-label={item.accessibleName}
            checked={isChecked(item.id)}
            // aria-disabled statt disabled: ein deaktiviertes Element
            // verlöre den Tastaturfokus; toggle() ignoriert Klicks solange
            aria-disabled={pending || undefined}
            onChange={() => void toggle(item)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary-solid"
          />
          {Icon && (
            <Icon
              className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary"
              strokeWidth={2}
              aria-hidden
            />
          )}
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm text-text-primary">{item.name}</span>
            {item.detail && (
              <span className="truncate text-xs text-text-tertiary">{item.detail}</span>
            )}
            {pending && <span className="text-xs text-text-tertiary">Wird gespeichert …</span>}
          </span>
        </label>
      </li>
    )
  }

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-labelledby={headingId}
      // Ein Klick auf den Text einer Zeile lässt den Fokus in der Auswahl; sonst
      // nähme ihn ein fokussierbarer Vorfahr, und der Aufrufer schlösse sie
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-placement={placement.side}
      style={{
        left: placement.offsetX,
        maxHeight: placement.maxHeight,
        maxWidth: placement.maxWidth,
        visibility: ready ? undefined : 'hidden'
      }}
      className={`titlebar-no-drag pointer-events-auto absolute z-30 focus:outline-none flex w-[min(380px,calc(100vw-2rem))] flex-col gap-1 rounded-lg border border-border bg-surface-0 p-2 text-left shadow-lg ${
        placement.side === 'top' ? 'bottom-full mb-1' : 'top-full mt-1'
      }`}
    >
      <p id={headingId} className="sr-only">
        {heading}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <label className="flex shrink-0 items-center gap-2 rounded-md border border-border-strong px-2 py-1 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30">
        <Search className="h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={2} aria-hidden />
        <span className="sr-only">{searchLabel}</span>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={searchLabel}
          className="min-w-0 flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none"
        />
      </label>

      <div ref={listRef} className="max-h-64 min-h-0 overflow-y-auto">
        {loading ? (
          <p className="px-2 py-2 text-xs text-text-tertiary">Wird geladen …</p>
        ) : (
          shown.map(({ group, rendered, more }) => (
            <div key={group.id} role={group.title ? 'group' : undefined} aria-label={group.title}>
              {group.title && (
                <p aria-hidden className="px-2 pt-2 text-xs font-semibold text-text-tertiary">
                  {group.title}
                </p>
              )}
              {group.items.length === 0 ? (
                <p className="px-2 py-2 text-xs text-text-secondary">{group.empty}</p>
              ) : rendered.length === 0 ? (
                <p className="px-2 py-2 text-xs text-text-secondary">{noMatch(trimmedQuery)}</p>
              ) : (
                <ul className="flex flex-col">{rendered.map(renderRow)}</ul>
              )}
              {more > 0 && (
                <p className="px-2 py-1.5 text-xs text-text-tertiary">
                  {more} weitere — grenzen Sie die Suche ein.
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {footnote && <p className="shrink-0 px-2 text-xs text-text-secondary">{footnote}</p>}

      <div className="flex shrink-0 justify-end border-t border-border pt-1.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-3 py-1 text-sm text-primary hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Fertig
        </button>
      </div>
    </div>
  )
}
