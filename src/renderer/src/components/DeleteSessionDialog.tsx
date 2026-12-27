import type { Session } from '../../../shared/types'
import type { DossierRef } from '../../../shared/types/Dossier'
import type { LiteratureRef } from '../../../shared/types/Literature'
import { dossierIdentification, dossierListName } from '../utils/dossierFormat'
import { keptNotesLine, sessionDeletionDetails } from '../../../shared/utils/sessionDeletionDetails'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { ConfirmDialog } from './ConfirmDialog'

interface DeleteSessionDialogProps {
  /** `literature`: verknüpfte Werke — sie bleiben in der Bibliothek (#279 PC 1). */
  session: Session & { literature?: LiteratureRef[] }
  /**
   * Issue #203 — title as the chosen view shows it (Klartext resolves
   * placeholders). Defaults to the stored, pseudonymized title.
   */
  displayTitle?: string
  /**
   * #205 AK 23 — Patientendossiers, aus denen die Sitzung beim Löschen
   * verschwindet (Stand beim Öffnen bzw. laufend aktualisiert).
   */
  dossiers?: DossierRef[]
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Single delete dialog for sessions (dashboard card and review editor).
 * The list names exactly what exists for this session (Issue #202, AK 3),
 * plus the patient dossiers it disappears from (#205 AK 23) and the notes
 * that stay (#265) and the linked literature, which stays too (#279).
 */
export function DeleteSessionDialog({
  session,
  displayTitle,
  dossiers = [],
  onConfirm,
  onCancel
}: DeleteSessionDialogProps): React.JSX.Element {
  const title = (displayTitle ?? session.title).trim()
  const message =
    title.length > 0
      ? `«${title}» und alle zugehörigen Daten unwiderruflich löschen?`
      : 'Diesen Eintrag und alle zugehörigen Daten unwiderruflich löschen?'
  // Notizen aus diesem Eintrag bleiben (#265 PC 2)
  const notes = useLiveQuery<number>(
    () => window.api.notes.countFromSession(session.id),
    [(cb) => window.api.notes.onChanged(() => cb())],
    0
  )
  const kept = notes.error
    ? ['Notizen, die daraus entstanden sind']
    : notes.data > 0
      ? [keptNotesLine(notes.data)]
      : []
  if (session.literature && session.literature.length > 0) kept.push('Verknüpfte Fachliteratur')

  return (
    <ConfirmDialog
      title="Eintrag löschen"
      message={message}
      details={sessionDeletionDetails(session)}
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
        },
        { heading: 'Erhalten bleiben:', items: kept }
      ]}
      confirmLabel="Löschen"
      destructive
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  )
}
