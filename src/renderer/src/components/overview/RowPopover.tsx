import { useCallback, useRef } from 'react'
import type { FocusEvent, ReactNode } from 'react'
import { useClickOutside } from '../../hooks/useClickOutside'

/**
 * Rahmen einer Auswahl am «…»-Knopf einer Zeile: deckt den Knopf-Rahmen (Bezug
 * der Platzierung) und schliesst bei Klick daneben oder wenn der Fokus geht.
 * `onClose(true)`: der Fokus gehört zurück an den Menüknopf.
 */
export function RowPopover({
  onClose,
  children
}: {
  onClose: () => void
  children: (close: () => void) => ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useClickOutside(ref, onClose)

  const closeAndReturnFocus = useCallback(() => {
    ref.current?.parentElement
      ?.querySelector<HTMLButtonElement>(':scope > button[aria-haspopup="menu"]')
      ?.focus()
    onClose()
  }, [onClose])

  function onBlur(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget
    if (next instanceof Node && !ref.current?.contains(next)) onClose()
  }

  return (
    <div ref={ref} onBlur={onBlur} className="pointer-events-none absolute inset-0">
      {children(closeAndReturnFocus)}
    </div>
  )
}
