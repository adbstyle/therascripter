import { useCallback, useEffect, useRef, useState } from 'react'
import type { FocusEvent, ReactNode, Ref } from 'react'
import { Plus } from 'lucide-react'
import { useClickOutside } from '../../hooks/useClickOutside'

const BUTTON =
  'inline-flex items-center gap-1 rounded-full border border-dashed border-border-strong px-2 py-px text-xs leading-4 text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/** «Verknüpfen» samt der Auswahl an seiner Stelle (#279). */
export function LinkPopoverButton({
  label,
  buttonRef,
  onOpenChange,
  popover
}: {
  label: string
  buttonRef?: Ref<HTMLButtonElement>
  /** Meldet, ob die Auswahl offen ist (der Editor hält dann Esc zurück). */
  onOpenChange?: (open: boolean) => void
  popover: (close: () => void) => ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    onOpenChange?.(open)
  }, [open, onOpenChange])

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  const closeOnOutside = useCallback(() => setOpen(false), [])
  useClickOutside(wrapperRef, closeOnOutside)

  // Fokus verlässt Knopf und Auswahl (Tab): die Auswahl schliesst
  function onBlur(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget
    if (open && next instanceof Node && !wrapperRef.current?.contains(next)) setOpen(false)
  }

  return (
    <div ref={wrapperRef} onBlur={onBlur} className="relative inline-flex">
      <button
        ref={(element) => {
          triggerRef.current = element
          if (typeof buttonRef === 'function') buttonRef(element)
          else if (buttonRef) buttonRef.current = element
        }}
        type="button"
        className={BUTTON}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Plus className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
        {label}
      </button>
      {open && popover(close)}
    </div>
  )
}
