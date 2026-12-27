import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Breite der Zeile aus Textspalte und Übersicht, unter der die Übersicht (300 px)
 * der Textspalte weniger als ~420 px liesse: sie legt sich dann als
 * Überlagerung über den Text. Gemessen am Platz, nicht an der Fensterbreite —
 * die Seitenleiste ist ein- und ausklappbar.
 */
const PANEL_OVERLAY_BELOW_PX = 720
/** Hysterese: erst ab dieser Breite wird die Überlagerung wieder zur Spalte daneben (kein Flattern beim Ziehen). */
const PANEL_OVERLAY_ABOVE_PX = 760

/**
 * Sichtbarkeit der «Übersicht» rechts neben einem geöffneten Text (Sitzung,
 * Dokument, Notiz). Die Vorgabe `reviewPanelOpen` gilt für alle drei Arten.
 */
export function useSidePanel() {
  // Sichtbarer Zustand der Übersicht. Er bleibt beim Wechsel zwischen «daneben»
  // und «Überlagerung» erhalten; gespeichert wird nur, wenn der Nutzer daneben
  // selbst umschaltet.
  const [panelShown, setPanelShown] = useState(false)
  const [overlay, setOverlay] = useState(false)
  // Callback-Ref: die Zeile steht erst nach dem Laden im DOM
  const [row, rowRef] = useState<HTMLDivElement | null>(null)
  const overlayRef = useRef(false)
  const measuredRef = useRef(false)
  const focusAfterPanelRef = useRef<'panel' | 'toggle' | null>(null)
  const toggleRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    window.api.settings.get('reviewPanelOpen').then((val) => {
      // In schmaler Spalte beginnt die Überlagerung geschlossen
      if (typeof val === 'boolean' && !overlayRef.current) setPanelShown(val)
    })
  }, [])

  const togglePanel = useCallback(() => {
    const next = !panelShown
    setPanelShown(next)
    if (overlay) {
      focusAfterPanelRef.current = next ? 'panel' : 'toggle'
    } else {
      window.api.settings.set('reviewPanelOpen', next)
    }
  }, [overlay, panelShown])
  const closeOverlay = useCallback(() => {
    focusAfterPanelRef.current = 'toggle'
    setPanelShown(false)
  }, [])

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
      const first = !measuredRef.current
      measuredRef.current = true
      overlayRef.current = next
      setOverlay(next)
      // Erste Messung schmal: die gespeicherte Vorgabe «offen» würde sonst den Text verdecken
      if (first && next) setPanelShown(false)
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
    setPanelShown,
    overlay,
    overlayRef,
    togglePanel,
    closeOverlay,
    rowRef,
    toggleRef,
    panelRef
  }
}
