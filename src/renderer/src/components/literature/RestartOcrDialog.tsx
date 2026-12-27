import { useEffect, useRef, useState } from 'react'
import { useToast } from '../../hooks/useToast'
import { DialogShell } from '../DialogShell'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/**
 * Rückfrage vor der neuen Texterkennung (#285): sie ersetzt auch guten Text,
 * und zurück geht es nicht.
 */
export function RestartOcrDialog({
  work,
  onClose
}: {
  work: LiteratureListItem
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const running = useRef(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  async function restart(): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      // `not-found`: die Seite wird ohnehin verlassen
      await window.api.literature.restartOcr(work.id)
    } catch (error) {
      console.error('[Fachliteratur] Texterkennung nicht neu gestartet:', error)
      toast.error('Die Texterkennung konnte nicht neu gestartet werden.')
      running.current = false
      setBusy(false)
      return
    }
    onClose()
  }

  // Die Seitenzahl ist erst nach einer ersten Verarbeitung bekannt
  const pages =
    work.partCount > 1
      ? `aller ${work.partCount.toLocaleString('de-CH')} Seiten`
      : work.partCount === 1
        ? 'der Seite'
        : 'aller Seiten'

  return (
    <DialogShell ariaLabel="Texterkennung neu starten?" onDismiss={busy ? () => {} : onClose}>
      <h3 className="mb-2 text-base font-semibold text-text-primary">Texterkennung neu starten?</h3>
      <div className="mb-4 flex flex-col gap-2 text-sm text-text-secondary">
        <p>
          TheraScript erkennt den Text {pages} neu und ersetzt den bisherigen. Das hilft, wenn der
          Text unleserlich ist oder durcheinander steht. Ein gut lesbarer Text wird dadurch eher
          schlechter, und Sie können ihn nicht zurückholen.
        </p>
        {work.wordCount > 0 && (
          <p>Bis alle Seiten erkannt sind, bleibt der bisherige Text lesbar.</p>
        )}
        <p>Erhalten bleiben: Titel, Autor, Jahr, Verknüpfungen und Originaldatei.</p>
      </div>
      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          className="rounded-lg px-4 py-2 text-sm text-text-secondary hover:bg-surface-2"
          onClick={busy ? undefined : onClose}
          aria-disabled={busy || undefined}
        >
          Abbrechen
        </button>
        <button
          type="button"
          className="rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-white hover:bg-primary-solid-hover aria-disabled:opacity-60"
          onClick={() => void restart()}
          aria-disabled={busy || undefined}
        >
          Neu starten
        </button>
      </div>
    </DialogShell>
  )
}
