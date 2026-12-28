import { useEffect, useRef, useState } from 'react'
import type { LiteratureText } from '../../../shared/types/Literature'

/**
 * Der veröffentlichte Text eines Werks (#278). Geladen wird nur, wenn sich die
 * Generation ändert oder ein Inhaltsverzeichnis dazukommt (#303); bis der neue
 * Text da ist, bleibt der alte stehen. `onBeforeReplace` läuft, bevor ein neuer
 * Text den angezeigten ersetzt. Bei gleicher Generation bleiben die Teile
 * dieselben Objekte, so bewegt sich die Leseseite nicht.
 */
export function useLiteratureText(
  workId: string,
  textGen: number,
  hasToc: boolean,
  onBeforeReplace: () => void
): { text: LiteratureText | null; failed: boolean } {
  const [text, setText] = useState<LiteratureText | null>(null)
  const [failed, setFailed] = useState(false)
  const beforeReplace = useRef(onBeforeReplace)
  beforeReplace.current = onBeforeReplace
  const shown = useRef(text)
  shown.current = text

  useEffect(() => {
    if (textGen === 0) return
    let cancelled = false
    window.api.literature.text(workId).then(
      (next) => {
        if (cancelled) return
        const current = shown.current
        if (current && next && current.gen === next.gen) {
          setText({ ...next, parts: current.parts })
        } else {
          beforeReplace.current()
          setText(next)
        }
        setFailed(false)
      },
      (error: unknown) => {
        console.error('[Fachliteratur] Text konnte nicht geladen werden:', error)
        if (!cancelled) setFailed(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [workId, textGen, hasToc])

  return { text, failed }
}
