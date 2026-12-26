import type { AiClientKey } from '../../ai/clients'
import type {
  AiAcceptResult,
  AiDossierRight,
  AiOverview,
  AiRemoveResult,
  AiRenameResult,
  AiSetRightsResult,
  AiSetUpResult
} from '../AiConnection'
import type { AiAccessPage } from '../AiAccess'
import type { AiNote, AiNoteTarget } from '../AiNote'

/** KI-Verbindungen (#260). */
export interface AiApi {
  overview(): Promise<AiOverview>
  setUp(client: AiClientKey): Promise<AiSetUpResult>
  /** Entfernt die Einrichtung samt Verbindung und offener Anfrage (#260 AK 12, PC 8). */
  remove(client: AiClientKey, confirmed: boolean): Promise<AiRemoveResult>
  accept(requestId: string, name: string, rights: AiDossierRight[]): Promise<AiAcceptResult>
  decline(requestId: string): Promise<void>
  /** Verbindung umbenennen (#240). */
  rename(connectionId: string, name: string): Promise<AiRenameResult>
  /** Ersetzt alle Rechte einer Verbindung; gilt ab dem nächsten Zugriff (#240 PC 1). */
  setRights(connectionId: string, rights: AiDossierRight[]): Promise<AiSetRightsResult>
  /** Löscht nur die Verbindung, die Einrichtung bleibt. Unbekannte ID: kein Fehler. */
  deleteConnection(connectionId: string): Promise<void>
  /** KI-Notizen eines Eintrags oder Patientendossiers, neueste zuerst (#265). */
  notes(target: AiNoteTarget): Promise<AiNote[]>
  /** Unbekannte ID: kein Fehler. */
  deleteNote(noteId: string): Promise<void>
  /** Zugriffsprotokoll einer Verbindung, neueste zuerst (#266). */
  accessLog(connectionId: string, before: number | null): Promise<AiAccessPage>
  /** Anfrage, Verbindung oder Einrichtung hat sich geändert. */
  onChanged(callback: () => void): () => void
}
