import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useClickOutside } from '../../hooks/useClickOutside'
import { settingsIconButton } from '../settings/settingsStyles'
import { AI_CONNECTION_TEXTS as T } from './aiTexts'
import { tooltip } from '../tooltip/tooltip'

const ITEM =
  'flex w-full items-center rounded-md px-3 py-2 text-left text-sm focus-visible:outline-none'

/** «…»-Menü einer Verbindung: umbenennen und löschen. */
export function AiConnectionMenu({
  name,
  onRename,
  onDelete
}: {
  name: string
  onRename: () => void
  onDelete: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRef = useRef<HTMLButtonElement>(null)

  const close = useCallback(() => setOpen(false), [])
  useClickOutside(menuRef, close)

  useEffect(() => {
    if (open) itemRef.current?.focus()
  }, [open])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!open) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      // Tab schliesst das Menü: zwischen den Einträgen führen die Pfeiltasten
      event.preventDefault()
      const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = items.indexOf(document.activeElement as HTMLElement)
      items[(at + step + items.length) % items.length]?.focus()
    }
  }

  function choose(action: () => void): void {
    // Der Dialog gibt den Fokus beim Schliessen an den Menüknopf zurück
    triggerRef.current?.focus()
    setOpen(false)
    action()
  }

  const label = T.moreActions(name)
  return (
    <div ref={menuRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        {...tooltip('Weitere Aktionen')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={settingsIconButton}
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-30 mt-1 w-40 rounded-lg border border-border bg-surface-0 p-1 shadow-lg"
        >
          <button
            ref={itemRef}
            type="button"
            role="menuitem"
            aria-label={T.actionLabel(T.rename, name)}
            onClick={() => choose(onRename)}
            className={`${ITEM} text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2`}
          >
            {T.rename}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label={T.actionLabel(T.delete, name)}
            onClick={() => choose(onDelete)}
            className={`${ITEM} text-error-text hover:bg-error-bg focus-visible:bg-error-bg`}
          >
            {T.delete}
          </button>
        </div>
      )}
    </div>
  )
}
