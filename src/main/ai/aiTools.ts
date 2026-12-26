import { z, type ZodType } from 'zod'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiConnection } from '../../shared/types/AiConnection'
import type { AiConnectionService } from './AiConnectionService'
import { formatEntry, formatEntryList, formatMasterData } from './aiReadFormat'
import type { AiReadService } from './AiReadService'
import type { AiDecision, AiRequestService } from './AiRequestService'

/**
 * Werkzeuge aus `shared/ai/tools.json`. Die Texte gehen an die KI-Anwendung:
 * nie Namen von Patienten, Pfade oder Fehlermeldungen. Einträge tragen ihre
 * zufällige Sitzungs-ID, Dossiers nur die Dossier-ID. Rechte werden bei jedem
 * Aufruf frisch gelesen (#260 PC 1).
 */

/** So lange wartet ein Aufruf auf den Entscheid; die Anfrage bleibt danach offen. */
export const DECISION_WAIT_MS = 45_000

export interface AiToolResult {
  text: string
  isError: boolean
}

export interface AiToolContext {
  client: AiClientKey
  /** false, solange die Ersteinrichtung nicht fertig ist. */
  setupComplete: () => boolean
  connections: Pick<AiConnectionService, 'findByClient' | 'dossierAccess'>
  requests: Pick<AiRequestService, 'open' | 'hasOpen' | 'declinedRecently'>
  reader: Pick<AiReadService, 'masterData' | 'entries' | 'entry'>
}

export const AI_TOOL_TEXTS = {
  notSetUp:
    'Therascript ist noch nicht fertig eingerichtet. Die Person muss die Einrichtung in Therascript abschliessen, danach nochmals fragen.',
  pending:
    'Die Anfrage ist in Therascript noch offen. Die Person muss dort entscheiden, danach nochmals fragen.',
  declined:
    'Die Anfrage wurde in Therascript abgelehnt. Nur wenn die Person sich doch verbinden will, verbindung_anfragen verwenden.',
  withdrawn:
    'Die Anfrage besteht nicht mehr. Nur wenn die Person sich verbinden will, verbindung_anfragen verwenden.',
  noDossiers:
    'Diese Verbindung darf derzeit kein Patientendossier lesen. Will die Person das ändern, verbindung_anfragen verwenden; sie legt die Rechte dann in Therascript fest.',
  unknownTool: 'Dieses Werkzeug kennt Therascript nicht.',
  unexpectedArguments: 'Dieses Werkzeug nimmt keine Angaben entgegen.',
  invalidArguments:
    'Die Angaben passen nicht zu diesem Werkzeug. Bitte die Felder aus seiner Beschreibung verwenden.',
  dossierNotFound:
    'Unter dieser Dossier-ID gibt es kein Patientendossier, das diese Verbindung lesen darf. dossiers_auflisten nennt die lesbaren.',
  entryNotFound:
    'Unter dieser Eintrags-ID gibt es keinen fertigen Eintrag, den diese Verbindung lesen darf. eintraege_auflisten nennt die lesbaren.',
  entryUnreadable: 'Therascript kann diesen Eintrag nicht lesen und gibt ihn deshalb nicht heraus.',
  noEntries: 'Dieses Patientendossier hat noch keinen Eintrag mit fertigem Transkript.',
  noSuchPage: (lastPage: number) => `Diese Seite gibt es nicht. Letzte Seite: ${lastPage}.`
} as const

const done = (text: string): AiToolResult => ({ text, isError: false })
const failed = (text: string): AiToolResult => ({ text, isError: true })

async function decisionWithin(decision: Promise<AiDecision>): Promise<AiDecision | 'pending'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'pending'>((resolve) => {
    timer = setTimeout(() => resolve('pending'), DECISION_WAIT_MS)
  })
  try {
    return await Promise.race([decision, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** Fragt die Person; null bei Annahme, sonst die Antwort an die KI-Anwendung. */
async function ask(context: AiToolContext): Promise<AiToolResult | null> {
  const decision = await decisionWithin(context.requests.open(context.client).decision)
  if (decision === 'accepted') return null
  if (decision === 'pending') return done(AI_TOOL_TEXTS.pending)
  return failed(AI_TOOL_TEXTS[decision])
}

async function requestConnection(context: AiToolContext): Promise<AiToolResult> {
  const answer = await ask(context)
  if (answer) return answer
  const access = context.connections.dossierAccess(context.client)
  if (!access) return failed(AI_TOOL_TEXTS.withdrawn)
  const writable = access.filter((entry) => entry.canWrite).length
  return done(
    `Die Verbindung mit Therascript besteht. Lesbare Patientendossiers: ${access.length}, davon auch änderbar: ${writable}. dossiers_auflisten nennt ihre Dossier-IDs.`
  )
}

/** Die Verbindung dieser KI-Anwendung; ohne sie wird zuerst die Person gefragt. */
async function connected(
  context: AiToolContext
): Promise<{ connection: AiConnection } | { answer: AiToolResult }> {
  const { client, connections, requests } = context
  const existing = connections.findByClient(client)
  if (existing) return { connection: existing }
  if (!requests.hasOpen(client) && requests.declinedRecently(client)) {
    return { answer: failed(AI_TOOL_TEXTS.declined) }
  }
  const answer = await ask(context)
  if (answer) return { answer }
  const connection = connections.findByClient(client)
  return connection ? { connection } : { answer: failed(AI_TOOL_TEXTS.withdrawn) }
}

async function listDossiers(context: AiToolContext): Promise<AiToolResult> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const access = context.connections.dossierAccess(context.client)
  if (!access) return failed(AI_TOOL_TEXTS.withdrawn)
  if (access.length === 0) return done(AI_TOOL_TEXTS.noDossiers)
  const lines = access.map(
    (entry) => `- ${entry.publicId}: ${entry.canWrite ? 'lesen und schreiben' : 'lesen'}`
  )
  return done(`Diese Verbindung hat Zugriff auf diese Dossier-IDs:\n${lines.join('\n')}`)
}

/**
 * Lesen mit Verbindung. `read` ist synchron: nach der Rechteprüfung darf kein
 * `await` mehr kommen (#261).
 */
async function reading(
  context: AiToolContext,
  read: (connectionId: string) => AiToolResult
): Promise<AiToolResult> {
  const found = await connected(context)
  return 'answer' in found ? found.answer : read(found.connection.id)
}

export interface AiToolHandler {
  args: ZodType<object>
  /** Antwort, wenn die Angaben nicht passen. */
  invalid: string
  run(context: AiToolContext, args: unknown): Promise<AiToolResult>
}

function tool<T extends object>(
  args: ZodType<T>,
  run: (context: AiToolContext, args: T) => Promise<AiToolResult>,
  invalid: string = AI_TOOL_TEXTS.invalidArguments
): AiToolHandler {
  return { args, invalid, run: (context, parsed) => run(context, parsed as T) }
}

const NO_ARGS = z.object({}).strict()
const dossierId = z.string().trim().toUpperCase().min(1).max(64)
const entryId = z.string().trim().toLowerCase().min(1).max(64)
const page = z.number().int().min(1).default(1)

export const AI_TOOL_HANDLERS: Record<string, AiToolHandler> = {
  verbindung_anfragen: tool(NO_ARGS, requestConnection, AI_TOOL_TEXTS.unexpectedArguments),
  dossiers_auflisten: tool(NO_ARGS, listDossiers, AI_TOOL_TEXTS.unexpectedArguments),
  stammdaten_lesen: tool(z.object({ dossier_id: dossierId }).strict(), (context, args) =>
    reading(context, (connectionId) => {
      const data = context.reader.masterData(connectionId, args.dossier_id)
      return data
        ? done(formatMasterData(args.dossier_id, data))
        : failed(AI_TOOL_TEXTS.dossierNotFound)
    })
  ),
  eintraege_auflisten: tool(
    z.object({ dossier_id: dossierId, seite: page }).strict(),
    (context, args) =>
      reading(context, (connectionId) => {
        const result = context.reader.entries(connectionId, args.dossier_id, args.seite)
        if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
        if (result.total === 0) return done(AI_TOOL_TEXTS.noEntries)
        if (args.seite > result.pages) return failed(AI_TOOL_TEXTS.noSuchPage(result.pages))
        return done(formatEntryList(args.dossier_id, args.seite, result))
      })
  ),
  eintrag_lesen: tool(z.object({ eintrag_id: entryId, seite: page }).strict(), (context, args) =>
    reading(context, (connectionId) => {
      const view = context.reader.entry(connectionId, args.eintrag_id)
      if (!view) return failed(AI_TOOL_TEXTS.entryNotFound)
      if (!view.readable) return failed(AI_TOOL_TEXTS.entryUnreadable)
      const text = formatEntry(view, args.seite)
      return typeof text === 'string' ? done(text) : failed(AI_TOOL_TEXTS.noSuchPage(text.lastPage))
    })
  )
}

export async function callAiTool(
  context: AiToolContext,
  tool: string,
  args: Record<string, unknown>
): Promise<AiToolResult> {
  if (!Object.hasOwn(AI_TOOL_HANDLERS, tool)) return failed(AI_TOOL_TEXTS.unknownTool)
  const handler = AI_TOOL_HANDLERS[tool]
  const parsed = handler.args.safeParse(args)
  if (!parsed.success) return failed(handler.invalid)
  if (!context.setupComplete()) return failed(AI_TOOL_TEXTS.notSetUp)
  return handler.run(context, parsed.data)
}
