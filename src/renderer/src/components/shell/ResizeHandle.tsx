import { useEffect } from 'react'
import type { ResizeHandleBindings } from '../../hooks/useResizablePanel'

export interface ResizeHandleProps extends ResizeHandleBindings {
  label: string
  /**
   * Seite der Leiste. Rechts liegt der Griff (12 px) mittig auf der Kante; links
   * ganz innen und nur 6 px breit, damit er keine Bedienelemente verdeckt.
   */
  edge: 'left' | 'right'
}

/** Unsichtbarer Griff an der Innenkante einer Seitenleiste; die Linie erscheint bei Bedarf. */
export function ResizeHandle({
  label,
  edge,
  resizing,
  cursor,
  onRelease,
  ...props
}: ResizeHandleProps): React.JSX.Element {
  useEffect(() => onRelease, [onRelease])

  return (
    <div
      {...props}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      style={{ cursor }}
      className={`titlebar-no-drag group absolute inset-y-0 z-20 touch-none focus:outline-none ${
        edge === 'right' ? '-right-1.5 w-3' : 'left-0 w-1.5'
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 w-px transition-colors duration-[60ms] group-hover:bg-primary group-focus-visible:w-[3px] group-focus-visible:bg-primary ${
          edge === 'right' ? 'left-[5px] group-focus-visible:left-1' : 'left-0'
        } ${resizing ? 'bg-primary' : 'bg-transparent'}`}
      />
    </div>
  )
}
