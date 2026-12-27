import { useEffect, useRef, useState } from 'react'
import type { LiteratureText } from '../../../shared/types/Literature'

/**
 * Der veröffentlichte Text eines Werks (#278). Geladen wird nur, wenn sich die
 * Generation ändert; bis der neue Text da ist, bleibt der alte stehen.
 * `onBeforeReplace` läuft, bevor ein neuer Text den angezeigten ersetzt.
 */
export function useLiteratureText(
  workId: string,
  textGen: number,
  onBeforeReplace: () => void
): { text: LiteratureText | null; failed: boolean } {
  const [text, setText] = useState<LiteratureText | null>(null)
  const [failed, setFailed] = useState(false)
  const beforeReplace = useRef(onBeforeReplace)
  beforeReplace.current = onBeforeReplace

  useEffect(() => {
    if (textGen === 0) return
    let cancelled = false
    window.api.literature.text(workId).then(
      (next) => {
        if (cancelled) return
        beforeReplace.current()
        setText(next)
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
  }, [workId, textGen])

  return { text, failed }
}
