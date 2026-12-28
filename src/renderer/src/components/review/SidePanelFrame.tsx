import { useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { X } from 'lucide-react'
import { useResizablePanel } from '../../hooks/useResizablePanel'
import { ResizeHandle } from '../shell/ResizeHandle'
import { tooltip } from '../tooltip/tooltip'

/** Platz, der für den Inhalt bleiben muss: daneben bzw. unter der Überlagerung. */
const CONTENT_RESERVE_PX = 320
const OVERLAY_RESERVE_PX = 48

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
 * Die rechte Seitenleiste aller Detailansichten (#290): getönt, über die ganze
 * Höhe neben Kopfbereich und Inhalt, in der Breite ziehbar. Die Zeile, in der sie steht, braucht
 * `relative` (Überlagerung).
 */
export function SidePanelFrame({
  isOpen,
  overlay = false,
  onClose,
  panelRef,
  children
}: SidePanelFrameProps): React.JSX.Element {
  const { ref, width, resizing, handleProps } = useResizablePanel({
    panel: 'sidePanel',
    edge: 'left',
    reserve: overlay ? OVERLAY_RESERVE_PX : CONTENT_RESERVE_PX
  })
  // Übergang nur beim Ein- und Ausblenden, nicht beim Ziehen oder Verkleinern des Fensters
  const [wasOpen, setWasOpen] = useState(isOpen)
  const [animating, setAnimating] = useState(false)
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen)
    setAnimating(true)
  }
  if (animating && resizing) setAnimating(false)

  return (
    // no-drag: Tabs und Schliessen-Knopf beginnen am oberen Fensterrand (Zieh-Streifen)
    <div
      ref={ref}
      className={
        overlay
          ? `titlebar-no-drag absolute inset-y-0 right-0 z-30 overflow-hidden shadow-xl ${isOpen ? '' : 'hidden'}`
          : `titlebar-no-drag relative flex-shrink-0 overflow-hidden ${
              animating ? 'transition-[width] duration-200 ease-in-out' : ''
            }`
      }
      style={{ width: overlay || isOpen ? width : 0 }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget) setAnimating(false)
      }}
      data-overlay={overlay ? 'true' : undefined}
    >
      {isOpen && <ResizeHandle label="Breite der Übersicht ändern" edge="left" {...handleProps} />}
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
        className="flex h-full flex-col border-l border-border bg-surface-1 focus:outline-none"
        style={{ width }}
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
