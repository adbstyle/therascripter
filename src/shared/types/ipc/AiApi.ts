import type { AiClientKey } from '../../ai/clients'
import type {
  AiAcceptResult,
  AiDossierRight,
  AiOverview,
  AiRemoveResult,
  AiSetUpResult
} from '../AiConnection'

/** KI-Verbindungen (#260). */
export interface AiApi {
  overview(): Promise<AiOverview>
  setUp(client: AiClientKey): Promise<AiSetUpResult>
  /** Entfernt die Einrichtung samt Verbindung und offener Anfrage (#260 AK 12, PC 8). */
  remove(client: AiClientKey, confirmed: boolean): Promise<AiRemoveResult>
  accept(requestId: string, name: string, rights: AiDossierRight[]): Promise<AiAcceptResult>
  decline(requestId: string): Promise<void>
  /** Anfrage, Verbindung oder Einrichtung hat sich geändert. */
  onChanged(callback: () => void): () => void
}
