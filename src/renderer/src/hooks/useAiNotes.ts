import { useLiveQuery, type LiveQuery } from './useLiveQuery'
import type { AiNote, AiNoteTarget } from '../../../shared/types/AiNote'

/**
 * KI-Notizen eines Eintrags oder Patientendossiers (#265), neu geladen bei
 * jeder Änderung. Anzeige und Löschdialog nutzen dieselbe Abfrage, damit der
 * Dialog genau das nennt, was verschwindet.
 */
export function useAiNotes(target: AiNoteTarget): LiveQuery<AiNote[]> {
  return useLiveQuery<AiNote[]>(
    () => window.api.ai.notes(target),
    [
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    []
  )
}
