import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import {
  PANEL_WIDTHS,
  type PanelLimits,
  type ResizablePanel
} from '../../../shared/constants/panel-widths'
import { savePanelWidth, setPanelWidth, usePanelWidth } from '../stores/panelWidths'

/** Bis zu dieser Zeigerbewegung ist es ein Klick und kein Ziehen. */
const CLICK_SLOP_PX = 3

/** Schrittweite der Pfeiltasten in Pixeln, ohne und mit Umschalttaste. */
const KEY_STEPS = {
  sidebar: { small: 8, large: 32 },
  sidePanel: { small: 24, large: 120 }
} as const

/** So lange und so nah am Klick, der zugeklappt hat, werden weitere Klicks verschluckt. */
const SWALLOW_MS = 1000
const SWALLOW_RADIUS_PX = 5
const SWALLOWED_EVENTS = ['pointerdown', 'mousedown', 'click', 'dblclick'] as const

/**
 * Nach dem Zuklappen per Klick rückt die Seite unter den Zeiger; der zweite Klick
 * eines Doppelklicks öffnete sonst, was dort liegt. Ohne Bindung an den Hook: er
 * verschwindet mit der Leiste.
 */
function swallowFollowUpClicks(x: number, y: number): void {
  const swallow = (event: MouseEvent): void => {
    if (Math.hypot(event.clientX - x, event.clientY - y) > SWALLOW_RADIUS_PX) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  SWALLOWED_EVENTS.forEach((type) => window.addEventListener(type, swallow, true))
  setTimeout(() => {
    SWALLOWED_EVENTS.forEach((type) => window.removeEventListener(type, swallow, true))
  }, SWALLOW_MS)
}

export interface ResizeHandleBindings {
  'aria-valuenow': number
  'aria-valuemin': number
  'aria-valuemax': number | undefined
  resizing: boolean
  cursor: 'col-resize' | 'e-resize' | 'w-resize'
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onPointerUp: (event: PointerEvent<HTMLElement>) => void
  onPointerCancel: () => void
  onLostPointerCapture: () => void
  onDoubleClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  /** Ein laufendes Ziehen beenden (der Griff verschwindet). */
  onRelease: () => void
}

interface Options {
  panel: ResizablePanel
  /** Seite der Leiste, an der der Griff sitzt. */
  edge: 'left' | 'right'
  /** So viele Pixel müssen für den Inhalt daneben bleiben. */
  reserve: number
  /**
   * Die Leiste ist zuklappbar: durch Ziehen unter die halbe Mindestbreite, Klick,
   * Enter oder Leertaste. Ohne diese Angabe teilen Doppelklick, Enter und
   * Leertaste den Platz hälftig zwischen Inhalt und Leiste.
   */
  onCollapse?: (viaKeyboard: boolean) => void
}

interface Drag {
  startX: number
  startWidth: number
  storedBefore: number
  /** Der Zeiger hat sich weiter als ein Klick bewegt. */
  dragged: boolean
  changed: boolean
  collapsed: boolean
  cursor: string
  userSelect: string
  onEscape: (event: globalThis.KeyboardEvent) => void
}

/**
 * Breite einer ziehbaren Seitenleiste. `ref` gehört an das Element, dessen
 * Elternelement den verfügbaren Platz vorgibt. Ein schmales Fenster begrenzt nur
 * die Anzeige, die gemerkte Breite bleibt.
 */
export function useResizablePanel({ panel, edge, reserve, onCollapse }: Options): {
  ref: (element: HTMLElement | null) => void
  width: number
  resizing: boolean
  /** Während des Ziehens zugeklappt; beim Loslassen folgt `onCollapse`. */
  collapsed: boolean
  handleProps: ResizeHandleBindings
} {
  const { min, max: fixedMax }: PanelLimits = PANEL_WIDTHS[panel]
  const stored = usePanelWidth(panel)
  const [element, ref] = useState<HTMLElement | null>(null)
  // 0 = unbekannt, dann gilt nur die feste Obergrenze
  const [parentWidth, setParentWidth] = useState(0)
  const [resizing, setResizing] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const dragRef = useRef<Drag | null>(null)

  const max =
    parentWidth > 0
      ? Math.max(min, Math.min(fixedMax ?? Infinity, parentWidth - reserve))
      : fixedMax
  const limit = max ?? Infinity
  const width = Math.min(stored, limit)
  const clamp = (value: number): number => Math.min(limit, Math.max(min, value))

  // Am Anschlag zeigt der Zeiger in die einzige Richtung, die noch geht
  const atMin = width <= min
  const atMax = width >= limit
  let cursor: ResizeHandleBindings['cursor'] = 'col-resize'
  if (collapsed) cursor = 'e-resize'
  else if (atMin !== atMax) cursor = atMin === (edge === 'right') ? 'e-resize' : 'w-resize'

  useLayoutEffect(() => {
    const parent = element?.parentElement
    if (!parent) return
    // Vor dem ersten Bild messen, damit nichts springt
    setParentWidth(parent.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (typeof next === 'number') setParentWidth(next)
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [element])

  useEffect(() => {
    if (resizing) document.body.style.cursor = cursor
  }, [resizing, cursor])

  /** Beendet das Ziehen; liefert den beendeten Zug, falls einer lief. */
  const finish = useCallback(
    (cancelled = false): Drag | null => {
      const drag = dragRef.current
      if (!drag) return null
      dragRef.current = null
      window.removeEventListener('keydown', drag.onEscape, true)
      document.body.style.cursor = drag.cursor
      document.body.style.userSelect = drag.userSelect
      setResizing(false)
      setCollapsed(false)
      // Abgebrochen oder zugeklappt gilt weiter die Breite von vor dem Zug
      if (cancelled || drag.collapsed) setPanelWidth(panel, drag.storedBefore)
      else if (drag.changed) savePanelWidth(panel)
      return drag
    },
    [panel]
  )

  const release = useCallback(() => {
    finish()
  }, [finish])

  const apply = (value: number): void => {
    if (value === width) return
    setPanelWidth(panel, value)
    savePanelWidth(panel)
  }

  const splitEvenly = (): void => {
    if (parentWidth > 0) apply(clamp(Math.round(parentWidth / 2)))
  }

  const handleProps: ResizeHandleBindings = {
    'aria-valuenow': width,
    'aria-valuemin': min,
    'aria-valuemax': max,
    resizing,
    cursor,
    onPointerDown: (event) => {
      if (event.button !== 0 || dragRef.current) return
      // Verhindert Textauswahl, der Fokus bleibt, wo er ist
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      const { style } = document.body
      // Esc bricht nur den Zug ab: die Seite darunter (Editor) sieht die Taste nicht
      const onEscape = (key: globalThis.KeyboardEvent): void => {
        if (key.key !== 'Escape') return
        key.preventDefault()
        key.stopImmediatePropagation()
        finish(true)
      }
      window.addEventListener('keydown', onEscape, true)
      dragRef.current = {
        onEscape,
        startX: event.clientX,
        startWidth: width,
        storedBefore: stored,
        dragged: false,
        changed: false,
        collapsed: false,
        cursor: style.cursor,
        userSelect: style.userSelect
      }
      style.cursor = cursor
      style.userSelect = 'none'
      setResizing(true)
    },
    onPointerMove: (event) => {
      const drag = dragRef.current
      if (!drag) return
      const delta = event.clientX - drag.startX
      if (!drag.dragged && Math.abs(delta) <= CLICK_SLOP_PX) return
      drag.dragged = true
      const wanted = drag.startWidth + (edge === 'right' ? delta : -delta)
      drag.collapsed = onCollapse !== undefined && wanted < min / 2
      setCollapsed(drag.collapsed)
      if (drag.collapsed) return
      const next = clamp(wanted)
      // Ohne Änderung nicht schreiben: sonst ersetzte ein Zug am Anschlag im
      // schmalen Fenster die gemerkte Breite durch die begrenzte
      if (!drag.changed && next === drag.startWidth) return
      drag.changed = true
      setPanelWidth(panel, next)
    },
    onPointerUp: (event) => {
      const drag = finish()
      if (!drag || !onCollapse || (drag.dragged && !drag.collapsed)) return
      if (!drag.dragged) swallowFollowUpClicks(event.clientX, event.clientY)
      onCollapse(false)
    },
    onPointerCancel: release,
    onLostPointerCapture: release,
    onDoubleClick: () => {
      if (!onCollapse) splitEvenly()
    },
    onKeyDown: (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // Pfeile verschieben die Kante in ihre Richtung
      const size = KEY_STEPS[panel][event.shiftKey ? 'large' : 'small']
      const step = edge === 'right' ? size : -size
      if (event.key === 'ArrowRight') apply(clamp(width + step))
      else if (event.key === 'ArrowLeft') apply(clamp(width - step))
      else if (event.key === 'Home') apply(min)
      else if (event.key === 'End') {
        if (max !== undefined) apply(max)
      } else if (event.key === 'Enter' || event.key === ' ') {
        if (onCollapse) onCollapse(true)
        else splitEvenly()
      } else return
      event.preventDefault()
    },
    onRelease: release
  }

  return { ref, width, resizing, collapsed, handleProps }
}
