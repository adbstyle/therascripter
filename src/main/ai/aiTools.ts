import { z, type ZodType } from 'zod'
import { SEARCH_MAX_QUERY_LENGTH } from '../../shared/search-config'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiConnection } from '../../shared/types/AiConnection'
import type { AiConnectionService } from './AiConnectionService'
import { formatEntry, formatEntryList, formatMasterData, formatSearch } from './aiReadFormat'
import { createMatcher } from './aiSearch'
import type { AiReadService } from './AiReadService'
import type { AiDecision, AiRequestService } from './AiRequestService'
import type { AiEntryChange, AiWriteResult, AiWriteService } from './AiWriteService'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'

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
  writer: Pick<AiWriteService, 'change'>
  /** Speichert ausstehende Eingaben im offenen Editor; wirft nie. */
  flushEdits: () => Promise<unknown>
}

const REJECTED = 'Abgelehnt, nichts gespeichert:'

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
  noSuchPage: (lastPage: number) => `Diese Seite gibt es nicht. Letzte Seite: ${lastPage}.`,
  saved: (parts: string[]) => `Gespeichert: ${parts.join(', ')}.`,
  unchanged: 'Nichts geändert: Der Eintrag enthält diesen Text bereits.',
  invalidChange: `${REJECTED} Die Angaben passen nicht zu diesem Werkzeug. eintrag_id und mindestens eines von titel, zusammenfassung oder korrekturen angeben; korrekturen ist eine Liste mit alt und neu.`,
  changeNotFound:
    'Abgelehnt, nichts gespeichert. Unter dieser Eintrags-ID gibt es keinen fertigen Eintrag, den diese Verbindung lesen darf. eintraege_auflisten nennt die lesbaren.',
  changeUnreadable:
    'Abgelehnt, nichts gespeichert. Therascript kann diesen Eintrag nicht lesen und gibt ihn deshalb nicht heraus.',
  readOnly: `${REJECTED} Diese Verbindung darf diesen Eintrag lesen, aber nicht ändern. Will die Person das ändern, verbindung_anfragen verwenden; sie legt die Rechte dann in Therascript fest.`,
  summarizing: `${REJECTED} Therascript erstellt Titel und Zusammenfassung dieses Eintrags noch. Später nochmals versuchen; Korrekturen am Transkript allein sind schon möglich.`,
  textNotFound: (n: number) =>
    `${REJECTED} Der Wortlaut in alt von Korrektur ${n} steht so nicht im Transkript. Den Eintrag mit eintrag_lesen neu lesen und den Wortlaut genau übernehmen.`,
  ambiguous: (n: number) =>
    `${REJECTED} Der Wortlaut in alt von Korrektur ${n} kommt mehrmals vor. In alt und neu mehr Text davor oder danach mitgeben.`,
  overlap: (n: number) =>
    `${REJECTED} Korrektur ${n} überschneidet sich mit einer anderen. Beide zu einer zusammenfassen.`,
  structure: (n: number | null) =>
    `${REJECTED} Zeilen, Sprecher, Zeitmarken und Platzhalter müssen unverändert bleiben, und keine Zeile darf leer werden. Das trifft auf ${n === null ? 'diese Korrekturen' : `Korrektur ${n}`} nicht zu.`,
  protectedPlace: `${REJECTED} Diese Stelle kann Therascript nicht sicher ändern. Die Person kann sie in Therascript selbst bearbeiten.`,
  placeholder: `${REJECTED} Ein Platzhalter ohne Nummer wie [PERSON] in Titel oder Zusammenfassung lässt sich nicht eindeutig zuordnen. Ihn gleich oft wie bisher verwenden oder neutral umschreiben.`,
  empty: `${REJECTED} Titel und Zusammenfassung dürfen nicht leer sein. Weglassen, was gleich bleiben soll.`,
  titleTooLong: `${REJECTED} Der Titel darf höchstens ${MAX_TITLE_CHARS} Zeichen haben, gerechnet mit dem Wortlaut hinter den Platzhaltern.`,
  summaryTooLong: `${REJECTED} Die Zusammenfassung darf höchstens ${MAX_SUMMARY_CHARS} Zeichen haben, gerechnet mit dem Wortlaut hinter den Platzhaltern.`,
  saveFailed: `${REJECTED} Therascript konnte die Änderung nicht speichern. Bitte später nochmals versuchen.`,
  saveUncertain:
    'Therascript kann nicht sagen, ob die Änderung gespeichert ist. Den Eintrag mit eintrag_lesen neu lesen.'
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

function changeAnswer(result: AiWriteResult): AiToolResult {
  if (result.ok) {
    const { corrections } = result
    const parts = [
      ...(result.title ? ['Titel'] : []),
      ...(result.summary ? ['Zusammenfassung'] : []),
      ...(corrections > 0
        ? [`${corrections} ${corrections === 1 ? 'Korrektur' : 'Korrekturen'} im Transkript`]
        : [])
    ]
    return done(parts.length > 0 ? AI_TOOL_TEXTS.saved(parts) : AI_TOOL_TEXTS.unchanged)
  }
  switch (result.reason) {
    case 'not-found':
      return failed(AI_TOOL_TEXTS.changeNotFound)
    case 'unreadable':
      return failed(AI_TOOL_TEXTS.changeUnreadable)
    case 'read-only':
      return failed(AI_TOOL_TEXTS.readOnly)
    case 'summarizing':
      return failed(AI_TOOL_TEXTS.summarizing)
    case 'title-empty':
    case 'summary-empty':
      return failed(AI_TOOL_TEXTS.empty)
    case 'title-too-long':
      return failed(AI_TOOL_TEXTS.titleTooLong)
    case 'summary-too-long':
      return failed(AI_TOOL_TEXTS.summaryTooLong)
    case 'placeholder':
      return failed(AI_TOOL_TEXTS.placeholder)
    case 'failed':
      return failed(AI_TOOL_TEXTS.saveFailed)
    case 'uncertain':
      return failed(AI_TOOL_TEXTS.saveUncertain)
    case 'text-not-found':
      return failed(AI_TOOL_TEXTS.textNotFound((result.index ?? 0) + 1))
    case 'ambiguous':
      return failed(AI_TOOL_TEXTS.ambiguous((result.index ?? 0) + 1))
    case 'overlap':
      return failed(AI_TOOL_TEXTS.overlap((result.index ?? 0) + 1))
    case 'structure':
      return failed(AI_TOOL_TEXTS.structure(result.index === null ? null : result.index + 1))
    case 'protected':
    case 'not-editable':
      return failed(AI_TOOL_TEXTS.protectedPlace)
  }
}

async function changeEntry(
  context: AiToolContext,
  args: AiEntryChange & { eintrag_id: string }
): Promise<AiToolResult> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const { id } = found.connection
  // Der offene Editor speichert zuerst; ab hier kein `await` mehr (#263)
  await context.flushEdits()
  if (context.connections.findByClient(context.client)?.id !== id) {
    return failed(AI_TOOL_TEXTS.withdrawn)
  }
  return changeAnswer(context.writer.change(id, args.eintrag_id, args))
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
/** Steuerzeichen ausser Umbruch und Tabulator, halbe Surrogatpaare. */
const INVALID_CHARS = /[^\P{Cc}\n\r\t]|\p{Cs}/u
const written = z.string().refine((value) => !INVALID_CHARS.test(value))
const correction = z.object({ alt: written.min(1).max(20_000), neu: written.max(20_000) }).strict()
const entryChange = z
  .object({
    eintrag_id: entryId,
    titel: written.optional(),
    zusammenfassung: written.optional(),
    korrekturen: z.array(correction).min(1).max(100).optional()
  })
  .strict()
  .refine(
    (a) => a.titel !== undefined || a.zusammenfassung !== undefined || a.korrekturen !== undefined
  )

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
  ),
  eintrag_aendern: tool(entryChange, changeEntry, AI_TOOL_TEXTS.invalidChange)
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
