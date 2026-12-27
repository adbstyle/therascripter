import { useRef, useState } from 'react'
import { useToast } from '../../hooks/useToast'
import { ConfirmDialog } from '../ConfirmDialog'
import { literatureDeletionDetails } from '../../../../shared/utils/literatureDeletionDetails'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/**
 * «Werk entfernen?» (#278 AK 7) — endgültig, in jedem Zustand möglich. Was
 * verknüpft ist, nennt der Dialog nicht (#279 OOS 4).
 */
export function RemoveWorkDialog({
  work,
  onClose
}: {
  work: LiteratureListItem
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const running = useRef(false)
  const [busy, setBusy] = useState(false)

  async function remove(): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      // `not-found`: das Werk ist schon weg, also ebenfalls am Ziel
      await window.api.literature.delete(work.id)
    } catch (error) {
      console.error('[Fachliteratur] Entfernen fehlgeschlagen:', error)
      toast.error(`«${work.title}» konnte nicht entfernt werden.`)
      running.current = false
      setBusy(false)
      return
    }
    onClose()
  }

  return (
    <ConfirmDialog
      title="Werk entfernen?"
      message={`«${work.title}» wird unwiderruflich gelöscht:`}
      sections={[{ items: literatureDeletionDetails(work) }]}
      closing={
        'Erhalten bleibt die Datei, aus der Sie das Werk abgelegt haben.' +
        (work.format === 'epub'
          ? ' Haben Sie das E-Book in Bücher geöffnet, bleibt die Kopie dort bestehen.'
          : '')
      }
      confirmLabel={busy ? 'Wird entfernt …' : 'Entfernen'}
      destructive
      busy={busy}
      onConfirm={() => void remove()}
      onCancel={onClose}
    />
  )
}
