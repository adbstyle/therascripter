import { useRef } from 'react'
import { useToast } from '../../hooks/useToast'
import { discardNoteDraft, resumeNoteDraft, suspendNoteDraft } from '../../stores/noteDrafts'
import { dossierIdentification, dossierListName } from '../../utils/dossierFormat'
import { ConfirmDialog } from '../ConfirmDialog'
import type { DossierRef } from '../../../../shared/types/Dossier'

interface DeleteNoteDialogProps {
  noteId: string
  dossiers: DossierRef[]
  onClose: () => void
  onDeleted?: () => void
}

/** «Notiz löschen?» (#265 AK 5) — endgültig. */
export function DeleteNoteDialog({
  noteId,
  dossiers,
  onClose,
  onDeleted
}: DeleteNoteDialogProps): React.JSX.Element {
  const toast = useToast()
  const busy = useRef(false)

  async function remove(): Promise<void> {
    if (busy.current) return
    busy.current = true
    // Kein Autosave mehr, während gelöscht wird
    suspendNoteDraft(noteId)
    try {
      await window.api.notes.delete(noteId)
    } catch (err) {
      console.error('[Notiz] Löschen fehlgeschlagen:', err)
      resumeNoteDraft(noteId)
      toast.error('Die Notiz konnte nicht gelöscht werden.')
      busy.current = false
      onClose()
      return
    }
    discardNoteDraft(noteId)
    onClose()
    onDeleted?.()
  }

  return (
    <ConfirmDialog
      title="Notiz löschen?"
      message="Die Notiz wird endgültig gelöscht."
      sections={[
        {
          heading:
            dossiers.length === 1
              ? 'Verschwindet aus dem Patientendossier:'
              : 'Verschwindet aus den Patientendossiers:',
          items: dossiers.map((d) => {
            const identification = dossierIdentification(d)
            return identification ? `${dossierListName(d)} (${identification})` : dossierListName(d)
          })
        }
      ]}
      confirmLabel="Notiz löschen"
      destructive
      onConfirm={() => void remove()}
      onCancel={onClose}
    />
  )
}
