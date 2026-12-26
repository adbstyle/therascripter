import { z, type ZodType } from 'zod'
import { SEARCH_MAX_QUERY_LENGTH } from '../../shared/search-config'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiConnection } from '../../shared/types/AiConnection'
import type { AiConnectionService } from './AiConnectionService'
import { formatEntry, formatEntryList, formatMasterData, formatSearch } from './aiReadFormat'
import { createMatcher } from './aiSearch'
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
  reader: Pick<AiReadService, 'masterData' | 'entries' | 'entry' | 'scan' | 'searchResult'>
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
  invalidSearch:
    'Die Angaben passen nicht zu diesem Werkzeug. suchtext braucht 2 bis 200 Zeichen mit mindestens einem Buchstaben oder einer Ziffer; dossier_id und fortsetzung sind freiwillig.',
  searchCursorGone:
    'Diese Suche lässt sich so nicht fortsetzen: Der Eintrag unter fortsetzung gehört nicht (mehr) dazu. Bitte ohne fortsetzung neu suchen.',
  nothingToSearch:
    'Diese Verbindung kann derzeit keinen Eintrag mit fertigem Transkript lesen. dossiers_auflisten nennt die lesbaren Patientendossiers.',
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

/**
 * Die Suche gibt zwischen Einträgen frei; danach wird die Verbindung neu geprüft,
 * und bis zur Antwort kommt kein `await` mehr (#262).
 */
async function searchEntries(
  context: AiToolContext,
  args: { suchtext: string; dossier_id?: string; fortsetzung?: string }
): Promise<AiToolResult> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const { id } = found.connection
  const scan = await context.reader.scan(id, {
    // Das Schema hat den Suchtext bereits geprüft
    match: createMatcher(args.suchtext)!,
    publicId: args.dossier_id ?? null,
    from: args.fortsetzung ?? null
  })
  if (scan === 'dossier-not-found') return failed(AI_TOOL_TEXTS.dossierNotFound)
  if (scan === 'cursor-gone') return failed(AI_TOOL_TEXTS.searchCursorGone)
  if (context.connections.findByClient(context.client)?.id !== id) {
    return failed(AI_TOOL_TEXTS.withdrawn)
  }
  const result = context.reader.searchResult(id, scan)
  if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
  if (result.total === 0) {
    return done(args.dossier_id ? AI_TOOL_TEXTS.noEntries : AI_TOOL_TEXTS.nothingToSearch)
  }
  return done(formatSearch(result))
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
const searchText = z
  .string()
  .max(SEARCH_MAX_QUERY_LENGTH)
  .refine((value) => createMatcher(value) !== null)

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
  ),
  eintraege_durchsuchen: tool(
    z
      .object({
        suchtext: searchText,
        dossier_id: dossierId.optional(),
        fortsetzung: entryId.optional()
      })
      .strict(),
    searchEntries,
    AI_TOOL_TEXTS.invalidSearch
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
