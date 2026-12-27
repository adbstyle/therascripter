import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Breite der Zeile aus Inhalt und rechter Seitenleiste, unter der die Leiste in
 * ihrer Standardbreite (340 px) dem Inhalt weniger als ~420 px liesse: sie legt
 * sich dann als Überlagerung darüber. Eine breiter gezogene Leiste lässt dem
 * Inhalt daneben immer mindestens 320 px. Gemessen am Platz, nicht an der Fensterbreite —
 * die Seitenleiste links ist ein- und ausklappbar.
 */
const PANEL_OVERLAY_BELOW_PX = 760
/** Hysterese: erst ab dieser Breite wird die Überlagerung wieder zur Spalte daneben (kein Flattern beim Ziehen). */
const PANEL_OVERLAY_ABOVE_PX = 800

/**
 * Sichtbarkeit der rechten Seitenleiste («Übersicht») einer Detailansicht (#290).
 * Daneben gilt die gemerkte Wahl `sidePanelOpen`, dieselbe für alle
 * Detailansichten und ohne eigene Wahl «eingeblendet». Als Überlagerung beginnt
 * sie immer geschlossen, und Umschalten dort ändert die Wahl nicht.
 */
export function useSidePanel() {
  // Gemerkte Wahl; null, bis sie geladen ist
  const [stored, setStored] = useState<boolean | null>(null)
  const [overlayOpen, setOverlayOpen] = useState(false)
  const [overlay, setOverlay] = useState(false)
  // Für diese Ansicht gezeigt, ohne die gemerkte Wahl zu ändern
  const [revealed, setRevealed] = useState(false)
  const revealBeforeMeasureRef = useRef(false)
  // Callback-Ref: die Zeile steht erst nach dem Laden im DOM
  const [row, rowRef] = useState<HTMLDivElement | null>(null)
  const overlayRef = useRef(false)
  const focusAfterPanelRef = useRef<'panel' | 'toggle' | null>(null)
  const toggleRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const panelShown = overlay ? overlayOpen : revealed || stored === true

  useEffect(() => {
    let cancelled = false
    const apply = (value: unknown): void => {
      // Eine inzwischen getroffene Wahl gewinnt
      if (!cancelled) setStored((current) => current ?? value !== false)
    }
    window.api.settings.get('sidePanelOpen').then(apply, () => apply(true))
    return () => {
      cancelled = true
    }
  }, [])

  const togglePanel = useCallback(() => {
    const next = !panelShown
    if (overlay) {
      setOverlayOpen(next)
      focusAfterPanelRef.current = next ? 'panel' : 'toggle'
    } else {
      setStored(next)
      setRevealed(false)
      void window.api.settings.set('sidePanelOpen', next)
    }
  }, [overlay, panelShown])
  const revealPanel = useCallback(() => {
    revealBeforeMeasureRef.current = true
    setRevealed(true)
    setOverlayOpen(true)
  }, [])
  const closeOverlay = useCallback(() => {
    focusAfterPanelRef.current = 'toggle'
    setOverlayOpen(false)
  }, [])
  /** Überlagerung ohne Fokuswechsel schliessen (sie verdeckte eine Fundstelle). */
  const hideOverlay = useCallback(() => setOverlayOpen(false), [])

  useEffect(() => {
    if (!row || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (typeof width !== 'number') return
      const next =
        width < PANEL_OVERLAY_BELOW_PX
          ? true
          : width >= PANEL_OVERLAY_ABOVE_PX
            ? false
            : overlayRef.current
      // Wird die Spalte zu schmal, erscheint die Leiste erst wieder auf Wunsch
      if (next && !overlayRef.current) setOverlayOpen(revealBeforeMeasureRef.current)
      revealBeforeMeasureRef.current = false
      overlayRef.current = next
      setOverlay(next)
    })
    observer.observe(row)
    return () => observer.disconnect()
  }, [row])

  // Fokus nur nach Nutzeraktion (Knopf, Esc), nicht beim Überschreiten der Schwelle.
  useEffect(() => {
    const target = focusAfterPanelRef.current
    focusAfterPanelRef.current = null
    if (target === 'panel') panelRef.current?.focus()
    if (target === 'toggle') toggleRef.current?.focus()
  }, [panelShown])

  return {
    panelShown,
    overlay,
    overlayRef,
    togglePanel,
    revealPanel,
    closeOverlay,
    hideOverlay,
    rowRef,
    toggleRef,
    panelRef
  }
}
