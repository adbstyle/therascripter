import { randomUUID } from 'crypto'
import type { AiClientKey } from '../../shared/ai/clients'

/**
 * Offene Verbindungsanfragen (#260). Nur im Speicher: mit dem Beenden der App
 * verfallen sie. Höchstens eine pro KI-Anwendung; weitere Aufrufe hängen sich
 * an dieselbe, und jeder meldet sich bei der Person wieder (#260 PC 5).
 */

/** `withdrawn`: die Anfrage wurde ohne Entscheid verworfen (Entfernen, Beenden). */
export type AiDecision = 'accepted' | 'declined' | 'withdrawn'

/** So lange fragt nach einer Ablehnung kein gewöhnlicher Zugriff erneut. */
export const DECLINE_COOLDOWN_MS = 60_000

export interface OpenAiRequest {
  id: string
  client: AiClientKey
  requestedAt: string
  decision: Promise<AiDecision>
}

interface Entry extends OpenAiRequest {
  settle: (decision: AiDecision) => void
}

export class AiRequestService {
  private pending = new Map<AiClientKey, Entry>()
  private declinedAt = new Map<AiClientKey, number>()

  constructor(
    private onAsked: () => void = () => {},
    private now: () => number = Date.now
  ) {}

  /** Die offene Anfrage dieser KI-Anwendung, sonst eine neue. */
  open(client: AiClientKey): OpenAiRequest {
    const open = this.pending.get(client)
    if (open) {
      open.requestedAt = new Date(this.now()).toISOString()
      this.onAsked()
      return open
    }
    let settle!: (decision: AiDecision) => void
    const decision = new Promise<AiDecision>((resolve) => {
      settle = resolve
    })
    const entry: Entry = {
      id: randomUUID(),
      client,
      requestedAt: new Date(this.now()).toISOString(),
      decision,
      settle
    }
    this.pending.set(client, entry)
    this.onAsked()
    return entry
  }

  hasOpen(client: AiClientKey): boolean {
    return this.pending.has(client)
  }

  find(requestId: string): OpenAiRequest | null {
    for (const entry of this.pending.values()) if (entry.id === requestId) return entry
    return null
  }

  /** Älteste zuerst. */
  list(): OpenAiRequest[] {
    return [...this.pending.values()]
  }

  /** false, wenn es die Anfrage nicht (mehr) gibt. */
  settle(requestId: string, decision: 'accepted' | 'declined'): boolean {
    const request = this.find(requestId)
    if (!request) return false
    if (decision === 'declined') this.declinedAt.set(request.client, this.now())
    else this.declinedAt.delete(request.client)
    this.drop(request.client, decision)
    return true
  }

  withdraw(client: AiClientKey): void {
    this.drop(client, 'withdrawn')
  }

  clear(): void {
    for (const client of [...this.pending.keys()]) this.drop(client, 'withdrawn')
  }

  declinedRecently(client: AiClientKey): boolean {
    const at = this.declinedAt.get(client)
    return at !== undefined && this.now() - at < DECLINE_COOLDOWN_MS
  }

  private drop(client: AiClientKey, decision: AiDecision): void {
    const entry = this.pending.get(client)
    if (!entry) return
    this.pending.delete(client)
    entry.settle(decision)
  }
}
