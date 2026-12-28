import { useEffect, useState } from 'react'

/**
 * Fenster im macOS-Vollbild (⌃⌘F)? Der Anfangszustand wird beim Einhängen
 * synchron gelesen (die Oberfläche kann erst nach dem Wechsel entstehen, z. B.
 * nach der Ersteinrichtung), danach meldet der Main-Prozess jeden Wechsel
 * (`nav:fullScreen`).
 */
export function useFullScreen(): boolean {
  const [fullScreen, setFullScreen] = useState(() => window.api.nav.isFullScreen())
  useEffect(() => window.api.nav.onFullScreen(setFullScreen), [])
  return fullScreen
}
