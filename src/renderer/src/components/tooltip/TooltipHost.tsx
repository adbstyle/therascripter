import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TOOLTIP_CLASS } from './tooltip'

export const SHOW_DELAY_MS = 100
/** So kurz nach einem Tooltip erscheint der nächste ohne Verzögerung. */
export const REOPEN_WINDOW_MS = 300
const GAP = 6
const MARGIN = 8

interface Bubble {
  target: HTMLElement
  text: string
  keys?: string
}

function targetOf(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? node.closest<HTMLElement>('[data-tooltip]') : null
}

/** Nicht bei offenem Menü, entferntem Knopf oder schon sichtbarem Text. */
function bubbleFor(target: HTMLElement): Bubble | null {
  const text = target.dataset.tooltip
  if (!text || !target.isConnected) return null
  if (target.getAttribute('aria-expanded') === 'true') return null
  // innerText lässt ausgeblendete Beschriftungen weg (jsdom kennt es nicht)
  if ((target.innerText as string | undefined)?.includes(text)) return null
  return { target, text, keys: target.dataset.tooltipKeys }
}

/**
 * Ein Tooltip für die ganze App: hört am `document` auf alle Elemente mit
 * `data-tooltip` (siehe `tooltip()`). Einmal in `App.tsx` eingehängt.
 */
export function TooltipHost(): React.JSX.Element | null {
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const bubbleRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let over: HTMLElement | null = null
    let active: HTMLElement | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let observer: MutationObserver | undefined
    let visible = false
    let hiddenAt = -Infinity
    // Fokus zeigt nur nach Tab: ein Dialog, der den Fokus zurückgibt, zeigt nichts
    let tabbed = false

    function hide(): void {
      clearTimeout(timer)
      observer?.disconnect()
      active = null
      if (!visible) return
      visible = false
      hiddenAt = Date.now()
      setBubble(null)
    }

    function show(target: HTMLElement): void {
      const next = bubbleFor(target)
      if (!next) return
      active = target
      visible = true
      setBubble(next)
      observer = new MutationObserver(() => {
        const current = bubbleFor(target)
        if (!current) hide()
        else {
          setBubble((old) =>
            old?.text === current.text && old.keys === current.keys ? old : current
          )
        }
      })
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-expanded', 'data-tooltip', 'data-tooltip-keys']
      })
    }

    function onPointerOver(event: PointerEvent): void {
      if (event.pointerType === 'touch') return
      const target = targetOf(event.target)
      if (target === over) return
      over = target
      hide()
      if (!target) return
      if (Date.now() - hiddenAt <= REOPEN_WINDOW_MS) show(target)
      else {
        active = target
        timer = setTimeout(() => show(target), SHOW_DELAY_MS)
      }
    }

    // Aus dem Fenster hinaus
    function onPointerOut(event: PointerEvent): void {
      if (event.relatedTarget) return
      over = null
      hide()
    }

    // `over` bleibt: erst nach dem Verlassen erscheint der Tooltip wieder
    function onPointerDown(event: PointerEvent): void {
      tabbed = false
      over = targetOf(event.target)
      hide()
    }

    // Nur mithören: Esc muss weiterhin Fenster schliessen
    function onKeyDown(event: KeyboardEvent): void {
      tabbed = event.key === 'Tab'
      if (!tabbed) hide()
    }

    function onFocusIn(event: FocusEvent): void {
      const target = targetOf(event.target)
      if (!tabbed || !target) return
      hide()
      show(target)
    }

    function onFocusOut(event: FocusEvent): void {
      if (active && targetOf(event.target) === active) hide()
    }

    const listeners = [
      [document, 'pointerover', onPointerOver],
      [document, 'pointerout', onPointerOut],
      [document, 'focusin', onFocusIn],
      [document, 'focusout', onFocusOut],
      [window, 'pointerdown', onPointerDown],
      [window, 'keydown', onKeyDown],
      [window, 'scroll', hide],
      [window, 'resize', hide]
    ] as unknown as [EventTarget, string, EventListener][]
    for (const [node, type, listener] of listeners) node.addEventListener(type, listener, true)
    // Ohne Capture: nur das Fenster selbst, nicht jedes Element
    window.addEventListener('blur', hide)

    return () => {
      for (const [node, type, listener] of listeners) node.removeEventListener(type, listener, true)
      window.removeEventListener('blur', hide)
      hide()
    }
  }, [])

  // Vor dem Zeichnen messen und setzen: über dem Knopf, sonst darunter
  useLayoutEffect(() => {
    const element = bubbleRef.current
    if (!bubble || !element) return
    const anchor = bubble.target.getBoundingClientRect()
    const { width, height } = element.getBoundingClientRect()
    const above = anchor.top - GAP - height
    const centered = anchor.left + anchor.width / 2 - width / 2
    element.style.left = `${Math.max(MARGIN, Math.min(centered, window.innerWidth - MARGIN - width))}px`
    element.style.top = `${above >= MARGIN ? above : anchor.bottom + GAP}px`
  }, [bubble])

  if (!bubble) return null
  return createPortal(
    <div
      ref={bubbleRef}
      data-testid="tooltip"
      aria-hidden
      className={`${TOOLTIP_CLASS} fixed z-[9999]`}
    >
      {bubble.text}
      {bubble.keys && <span className="ml-2 text-white/70">{bubble.keys}</span>}
    </div>,
    document.body
  )
}
