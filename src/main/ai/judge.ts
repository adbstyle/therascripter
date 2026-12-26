import { z } from 'zod'
import { AI_CLIENT_KEYS, AI_CLIENTS, type AiClientKey } from '../../shared/ai/clients'

/**
 * Urteil über die Gegenseite des Sockets (#260 PC 1). Grundlage ist der Bericht
 * von `therascript-mcp --identify` über die Apple-Signaturen; was die
 * Gegenseite selbst meldet, zählt nie. Im Zweifel abgewiesen.
 *
 * Grenze: Das hält andere KI-Anwendungen und versehentliche Zugriffe ab, kein
 * böswilliges Programm desselben Benutzers. Geprüft wird, was beim Prüfen
 * hinter den PIDs der Eltern läuft, nicht, wer das Hilfsprogramm gestartet hat
 * (ein Elternprozess kann sich per execv ersetzen). Ein solches Programm kann
 * die Daten ohnehin direkt lesen (#260 AK 11).
 */

/** Höchstzahl Eltern in der Kette, wie das Prüfprogramm sie liefert. */
const MAX_CHAIN_LENGTH = 12

const ProcessSchema = z.object({
  pid: z.number().int().nonnegative(),
  ppid: z.number().int().nonnegative(),
  path: z.string(),
  identifier: z.string(),
  team: z.string(),
  cdhash: z.string(),
  valid: z.boolean(),
  anthropic: z.boolean()
})

const ReportSchema = z.object({
  /** Der Prüfprozess selbst: dieselbe Datei wie das echte Hilfsprogramm. */
  self: ProcessSchema,
  /** Gegenseite des Sockets. */
  peer: ProcessSchema,
  /** Eltern von `peer`, von unten nach oben. */
  chain: z.array(ProcessSchema).max(MAX_CHAIN_LENGTH)
})

export type ProcessIdentity = z.infer<typeof ProcessSchema>
export type CallerReport = z.infer<typeof ReportSchema>

export type Verdict =
  | { kind: 'client'; client: AiClientKey }
  /** Die Gegenseite ist nicht das Hilfsprogramm dieser App (z. B. nach einem Update). */
  | { kind: 'stale' }
  /** `reason` nur fürs Log: nie Pfade, Namen oder Inhalte. */
  | { kind: 'reject'; reason: string }

const reject = (reason: string): Verdict => ({ kind: 'reject', reason })

export function judge(input: unknown): Verdict {
  if (typeof input !== 'object' || input === null || 'error' in input) return reject('no-report')
  const parsed = ReportSchema.safeParse(input)
  if (!parsed.success) return reject('bad-report')
  const { self, peer, chain } = parsed.data

  if (!self.valid || self.cdhash === '') return reject('self-invalid')
  if (!peer.valid || peer.cdhash !== self.cdhash) return { kind: 'stale' }

  let child = peer
  for (const parent of chain) {
    // Eine Lücke hiesse: ein Prozess dazwischen wurde nicht geprüft
    if (parent.pid <= 1 || parent.pid !== child.ppid) return reject('chain-broken')
    if (!parent.valid || !parent.anthropic) return reject(`untrusted-parent:${parent.identifier}`)
    const client = AI_CLIENT_KEYS.find((key) => AI_CLIENTS[key].identifier === parent.identifier)
    if (client) return { kind: 'client', client }
    child = parent
  }
  return reject('no-client')
}
