import type { ReactNode, Ref } from 'react'
import { X } from 'lucide-react'
import { tooltip } from '../tooltip/tooltip'

export interface SidePanelFrameProps {
  isOpen: boolean
  /**
   * Schmale Textspalte: das Panel liegt als Überlagerung über dem Text statt
   * daneben und hat einen eigenen Schliessen-Knopf.
   */
  overlay?: boolean
  onClose?: () => void
  /** Fokusziel beim Öffnen der Überlagerung. */
  panelRef?: Ref<HTMLElement>
  children: ReactNode
}

/**
 * Die rechte Seitenleiste aller Detailansichten (#290): 340 px, getönt, über die
 * ganze Höhe neben Kopfbereich und Inhalt. Die Zeile, in der sie steht, braucht
 * `relative` (Überlagerung).
 */
export function SidePanelFrame({
  isOpen,
  overlay = false,
  onClose,
  panelRef,
  children
}: SidePanelFrameProps): React.JSX.Element {
  return (
    <div
      className={
        overlay
          ? `absolute inset-y-0 right-0 z-30 w-[340px] overflow-hidden shadow-xl ${
              isOpen ? '' : 'hidden'
            }`
          : `flex-shrink-0 overflow-hidden transition-[width] duration-200 ease-in-out ${
              isOpen ? 'w-[340px]' : 'w-0'
            }`
      }
      data-overlay={overlay ? 'true' : undefined}
    >
      {/*
       * `inert` on the inner container removes the entire side panel from
       * the keyboard tab order and the accessibility tree while it is
       * collapsed (AC9). The width transition still plays so the close
       * animation shows content sliding out instead of jump-cutting.
       */}
      <aside
        ref={panelRef}
        aria-label="Übersicht"
        tabIndex={-1}
        className="flex h-full w-[340px] flex-col border-l border-border bg-surface-1 focus:outline-none"
        inert={!isOpen}
      >
        {overlay && (
          <div className="flex justify-end border-b border-border px-2 py-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="Übersicht schliessen"
              {...tooltip('Schliessen', 'Esc')}
              className="flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          </div>
        )}
        {children}
      </aside>
    </div>
  )
}
