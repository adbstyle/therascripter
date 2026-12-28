import type { ReactNode } from 'react'
import { useResizablePanel } from '../../hooks/useResizablePanel'
import { ResizeHandle } from './ResizeHandle'

/** Platz, der neben der Seitenleiste für die Seite bleiben muss. */
const PAGE_RESERVE_PX = 330

export interface SidebarFrameProps {
  onCollapse: (viaKeyboard: boolean) => void
  children: ReactNode
}

/**
 * Rahmen und Breite der Seitenleiste. Eigene Komponente, damit das Ziehen nur
 * den Rahmen neu rendert, nicht den Inhalt.
 */
export default function SidebarFrame({
  onCollapse,
  children
}: SidebarFrameProps): React.JSX.Element {
  const { ref, width, collapsed, handleProps } = useResizablePanel({
    panel: 'sidebar',
    edge: 'right',
    reserve: PAGE_RESERVE_PX,
    onCollapse
  })

  return (
    // pt-11: Platz für die Kopfzeile (TitleBar), die darüber liegt.
    // Beim Zuklappen im Zug bleiben Rahmen und Griff stehen (Pointer Capture)
    <div
      ref={ref}
      className="relative flex min-h-0 shrink-0 bg-surface-1 pt-11"
      style={{ width: collapsed ? 0 : width }}
      data-collapsed={collapsed || undefined}
    >
      <nav
        aria-label="Seitenleiste"
        inert={collapsed}
        className={`min-w-0 flex-1 flex-col gap-1 overflow-y-auto border-r border-border bg-surface-1 px-2 py-3 ${
          collapsed ? 'hidden' : 'flex'
        }`}
      >
        {children}
      </nav>
      <ResizeHandle label="Breite der Seitenleiste ändern" edge="right" {...handleProps} />
    </div>
  )
}
