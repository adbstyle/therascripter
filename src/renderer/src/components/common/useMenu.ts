import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'

/**
 * Verhalten eines Menüknopfs: `rootRef` und `onKeyDown` an den Rahmen um Knopf
 * und Menü, `triggerRef` und `toggle` an den Knopf.
 */
export function useMenu(): {
  open: boolean
  rootRef: RefObject<HTMLDivElement | null>
  triggerRef: RefObject<HTMLButtonElement | null>
  toggle: () => void
  choose: (action: () => void) => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
} {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  // Nur offen lauschen: eine Übersicht hat tausende Menüknöpfe
  useEffect(() => {
    if (!open) return
    function onMouseDown(event: MouseEvent): void {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open])

  useEffect(() => {
    if (open) rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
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
      const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = items.indexOf(document.activeElement as HTMLElement)
      items[(at + step + items.length) % items.length]?.focus()
    }
  }

  function choose(action: () => void): void {
    // Ein Dialog gibt den Fokus beim Schliessen an den Menüknopf zurück
    triggerRef.current?.focus()
    setOpen(false)
    action()
  }

  return { open, rootRef, triggerRef, toggle: () => setOpen((value) => !value), choose, onKeyDown }
}
