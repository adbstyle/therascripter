import { z, type ZodType } from 'zod'
import { SEARCH_MAX_QUERY_LENGTH } from '../../shared/search-config'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiConnection } from '../../shared/types/AiConnection'
import type { AiConnectionService } from './AiConnectionService'
import {
  formatEntry,
  formatEntryList,
  formatMasterData,
  formatNotes,
  formatSearch
} from './aiReadFormat'
import { createMatcher } from './aiSearch'
import type { AiReadService } from './AiReadService'
import type { AiDecision, AiRequestService } from './AiRequestService'
import type {
  AiAssignmentAction,
  AiAssignmentResult,
  AiEntryChange,
  AiNoteResult,
  AiWriteResult,
  AiWriteService
} from './AiWriteService'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'
import { MAX_AI_NOTE_CHARS, MAX_AI_NOTE_LINKS } from '../../shared/validation/ai-schemas'

/**
 * Werkzeuge aus `shared/ai/tools.json`. Die Texte gehen an die KI-Anwendung:
 * nie Namen von Patienten, Titel, Pfade oder Fehlermeldungen. Einträge tragen ihre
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
  reader: Pick<
    AiReadService,
    'masterData' | 'entries' | 'entry' | 'scan' | 'searchResult' | 'notes'
  >
  writer: Pick<AiWriteService, 'change' | 'changeAssignment' | 'addNote'>
  /** Speichert ausstehende Eingaben im offenen Editor; wirft nie. */
  flushEdits: () => Promise<unknown>
}

const REJECTED = 'Abgelehnt, nichts gespeichert:'
const ASK_FOR_RIGHTS =
  'Will die Person das ändern, verbindung_anfragen verwenden; sie legt die Rechte dann in Therascript fest.'
const ENTRY_NOT_FOUND =
  'Unter dieser Eintrags-ID gibt es keinen fertigen Eintrag, den diese Verbindung lesen darf. eintraege_auflisten nennt die lesbaren.'
const ENTRY_UNREADABLE =
  'Therascript kann diesen Eintrag nicht lesen und gibt ihn deshalb nicht heraus.'
const DOSSIER_NOT_FOUND =
  'Unter dieser Dossier-ID gibt es kein Patientendossier, das diese Verbindung lesen darf. dossiers_auflisten nennt die lesbaren.'
const NOT_CHANGED = 'Abgelehnt, nichts geändert:'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const noteReadOnly = (n: number, field: string): string =>
  `${REJECTED} Nr. ${n} in ${field} darf diese Verbindung lesen, aber nicht ändern. ${ASK_FOR_RIGHTS}`

export const AI_TOOL_TEXTS = {
  notSetUp:
    'Therascript ist noch nicht fertig eingerichtet. Die Person muss die Einrichtung in Therascript abschliessen, danach nochmals fragen.',
  pending:
    'Die Anfrage ist in Therascript noch offen. Die Person muss dort entscheiden, danach nochmals fragen.',
  declined:
    'Die Anfrage wurde in Therascript abgelehnt. Nur wenn die Person sich doch verbinden will, verbindung_anfragen verwenden.',
  withdrawn:
    'Die Anfrage besteht nicht mehr. Nur wenn die Person sich verbinden will, verbindung_anfragen verwenden.',
  noDossiers: `Diese Verbindung darf derzeit kein Patientendossier lesen. ${ASK_FOR_RIGHTS}`,
  unknownTool: 'Dieses Werkzeug kennt Therascript nicht.',
  unexpectedArguments: 'Dieses Werkzeug nimmt keine Angaben entgegen.',
  invalidArguments:
    'Die Angaben passen nicht zu diesem Werkzeug. Bitte die Felder aus seiner Beschreibung verwenden.',
  dossierNotFound: DOSSIER_NOT_FOUND,
  entryNotFound: ENTRY_NOT_FOUND,
  entryUnreadable: ENTRY_UNREADABLE,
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
  changeNotFound: `Abgelehnt, nichts gespeichert. ${ENTRY_NOT_FOUND}`,
  changeUnreadable: `Abgelehnt, nichts gespeichert. ${ENTRY_UNREADABLE}`,
  readOnly: `${REJECTED} Diese Verbindung darf diesen Eintrag lesen, aber nicht ändern. ${ASK_FOR_RIGHTS}`,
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
  placeholder: `${REJECTED} Ein Platzhalter ohne Nummer wie [PERSON] lässt sich so nicht eindeutig zuordnen. Im Titel keinen verwenden. In Zusammenfassung und Transkript Sätze mit solchen Platzhaltern unverändert lassen; in der Zusammenfassung kann man sie auch alle weglassen und neutral umschreiben. Sonst kann die Person die Stelle in Therascript selbst bearbeiten.`,
  empty: `${REJECTED} Titel und Zusammenfassung dürfen nicht leer sein. Weglassen, was gleich bleiben soll.`,
  titleTooLong: `${REJECTED} Der Titel darf höchstens ${MAX_TITLE_CHARS} Zeichen haben.`,
  summaryTooLong: `${REJECTED} Die Zusammenfassung darf höchstens ${MAX_SUMMARY_CHARS} Zeichen haben.`,
  saveFailed: `${REJECTED} Therascript konnte die Änderung nicht speichern. Bitte später nochmals versuchen.`,
  saveUncertain:
    'Therascript kann nicht sagen, ob die Änderung gespeichert ist. Den Eintrag mit eintrag_lesen neu lesen.',
  assigned: (id: string) =>
    `Geändert: Der Eintrag ist jetzt auch dem Patientendossier ${id} zugeordnet.`,
  unassigned: (id: string) =>
    `Geändert: Der Eintrag ist dem Patientendossier ${id} nicht mehr zugeordnet.`,
  alreadyAssigned: (id: string) =>
    `Nichts geändert: Der Eintrag ist dem Patientendossier ${id} bereits zugeordnet.`,
  notAssigned: (id: string) =>
    `Nichts geändert: Der Eintrag ist dem Patientendossier ${id} nicht zugeordnet.`,
  assignEntryNotFound: `Abgelehnt, nichts geändert. ${ENTRY_NOT_FOUND}`,
  assignDossierNotFound: `Abgelehnt, nichts geändert. ${DOSSIER_NOT_FOUND}`,
  dossierReadOnly: `${NOT_CHANGED} Diese Verbindung darf dieses Patientendossier lesen, aber nicht ändern. ${ASK_FOR_RIGHTS}`,
  assignReadOnly: `${NOT_CHANGED} Diese Verbindung darf kein Patientendossier ändern, in dem der Eintrag bisher liegt. ${ASK_FOR_RIGHTS}`,
  lastWritable: `${NOT_CHANGED} Der Eintrag muss danach noch in einem anderen Patientendossier liegen, das diese Verbindung ändern darf. Soll er umziehen, ihn zuerst mit eintrag_zuordnen dem neuen zuordnen.`,
  assignFailed: `${NOT_CHANGED} Therascript konnte die Zuordnung nicht speichern. Bitte später nochmals versuchen.`,
  invalidAssignment: `${NOT_CHANGED} Die Angaben passen nicht zu diesem Werkzeug. eintrag_id und dossier_id angeben.`,
  noteSaved: (entries: number, dossiers: number) => {
    const parts = [
      ...(entries > 0 ? [plural(entries, 'Eintrag', 'Einträgen')] : []),
      ...(dossiers > 0 ? [plural(dossiers, 'Patientendossier', 'Patientendossiers')] : [])
    ]
    return `Gespeichert: Die Notiz ist mit ${parts.join(' und ')} verknüpft. Ändern lässt sie sich nicht mehr; löschen kann sie die Person in Therascript.`
  },
  noteEntryNotFound: (n: number) =>
    `${REJECTED} Nr. ${n} in eintrag_ids ist kein fertiger Eintrag, den diese Verbindung lesen darf. eintraege_auflisten nennt die lesbaren.`,
  noteDossierNotFound: (n: number) =>
    `${REJECTED} Nr. ${n} in dossier_ids ist kein Patientendossier, das diese Verbindung lesen darf. dossiers_auflisten nennt die lesbaren.`,
  noteEntryReadOnly: (n: number) => noteReadOnly(n, 'eintrag_ids'),
  noteDossierReadOnly: (n: number) => noteReadOnly(n, 'dossier_ids'),
  noteEmpty: `${REJECTED} Die Notiz darf nicht leer sein.`,
  noteTooLong: `${REJECTED} Die Notiz darf höchstens ${MAX_AI_NOTE_CHARS} Zeichen haben.`,
  noteFailed: `${REJECTED} Therascript konnte die Notiz nicht speichern. Bitte später nochmals versuchen.`,
  invalidNote: `${REJECTED} Die Angaben passen nicht zu diesem Werkzeug. text und mindestens eine ID in eintrag_ids oder dossier_ids angeben, je höchstens ${MAX_AI_NOTE_LINKS}.`,
  invalidNoteRead:
    'Die Angaben passen nicht zu diesem Werkzeug. Genau eines von eintrag_id oder dossier_id angeben; seite ist freiwillig.',
  noNotes: 'Hier gibt es keine Notiz, die diese Verbindung lesen darf.'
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
 * Lesen oder Zuordnen mit Verbindung. `read` ist synchron: nach der Rechteprüfung darf kein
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

/** Nur Texte nach bestandener Prüfung nennen die Dossier-ID, Ablehnungen nie. */
function assignmentAnswer(
  result: AiAssignmentResult,
  action: AiAssignmentAction,
  publicId: string
): AiToolResult {
  const assign = action === 'assign'
  switch (result) {
    case 'changed':
      return done((assign ? AI_TOOL_TEXTS.assigned : AI_TOOL_TEXTS.unassigned)(publicId))
    case 'unchanged':
      return done((assign ? AI_TOOL_TEXTS.alreadyAssigned : AI_TOOL_TEXTS.notAssigned)(publicId))
    case 'entry-not-found':
      return failed(AI_TOOL_TEXTS.assignEntryNotFound)
    case 'dossier-not-found':
      return failed(AI_TOOL_TEXTS.assignDossierNotFound)
    case 'dossier-read-only':
      return failed(AI_TOOL_TEXTS.dossierReadOnly)
    case 'entry-read-only':
      return failed(AI_TOOL_TEXTS.assignReadOnly)
    case 'last-writable':
      return failed(AI_TOOL_TEXTS.lastWritable)
    case 'failed':
      return failed(AI_TOOL_TEXTS.assignFailed)
  }
}

function noteAnswer(result: AiNoteResult): AiToolResult {
  if (result.ok) return done(AI_TOOL_TEXTS.noteSaved(result.entries, result.dossiers))
  switch (result.reason) {
    case 'entry-not-found':
      return failed(AI_TOOL_TEXTS.noteEntryNotFound(result.index + 1))
    case 'dossier-not-found':
      return failed(AI_TOOL_TEXTS.noteDossierNotFound(result.index + 1))
    case 'entry-read-only':
      return failed(AI_TOOL_TEXTS.noteEntryReadOnly(result.index + 1))
    case 'dossier-read-only':
      return failed(AI_TOOL_TEXTS.noteDossierReadOnly(result.index + 1))
    case 'empty':
      return failed(AI_TOOL_TEXTS.noteEmpty)
    case 'too-long':
      return failed(AI_TOOL_TEXTS.noteTooLong)
    case 'failed':
      return failed(AI_TOOL_TEXTS.noteFailed)
  }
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

const assignment = z.object({ eintrag_id: entryId, dossier_id: dossierId }).strict()

const newNote = z
  .object({
    text: written,
    eintrag_ids: z.array(entryId).max(MAX_AI_NOTE_LINKS).optional(),
    dossier_ids: z.array(dossierId).max(MAX_AI_NOTE_LINKS).optional()
  })
  .strict()
  .refine((a) => (a.eintrag_ids?.length ?? 0) + (a.dossier_ids?.length ?? 0) > 0)
const noteTarget = z
  .object({ eintrag_id: entryId.optional(), dossier_id: dossierId.optional(), seite: page })
  .strict()
  .refine((a) => (a.eintrag_id === undefined) !== (a.dossier_id === undefined))

/** Kein flushEdits: es wird kein Text geschrieben. */
const assignmentTool = (action: AiAssignmentAction): AiToolHandler =>
  tool(
    assignment,
    (context, args) =>
      reading(context, (connectionId) =>
        assignmentAnswer(
          context.writer.changeAssignment(connectionId, args.eintrag_id, args.dossier_id, action),
          action,
          args.dossier_id
        )
      ),
    AI_TOOL_TEXTS.invalidAssignment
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
  eintrag_aendern: tool(entryChange, changeEntry, AI_TOOL_TEXTS.invalidChange),
  eintrag_zuordnen: assignmentTool('assign'),
  zuordnung_loesen: assignmentTool('unassign'),
  notiz_ablegen: tool(
    newNote,
    (context, args) =>
      reading(context, (connectionId) =>
        noteAnswer(
          context.writer.addNote(connectionId, {
            text: args.text,
            entryIds: args.eintrag_ids ?? [],
            publicIds: args.dossier_ids ?? []
          })
        )
      ),
    AI_TOOL_TEXTS.invalidNote
  ),
  notizen_lesen: tool(
    noteTarget,
    (context, args) =>
      reading(context, (connectionId) => {
        const target =
          args.eintrag_id !== undefined
            ? { entryId: args.eintrag_id }
            : { publicId: args.dossier_id! }
        const result = context.reader.notes(connectionId, target, args.seite)
        if (!result) {
          return failed(
            'entryId' in target ? AI_TOOL_TEXTS.entryNotFound : AI_TOOL_TEXTS.dossierNotFound
          )
        }
        if (result.total === 0) return done(AI_TOOL_TEXTS.noNotes)
        if (args.seite > result.pages) return failed(AI_TOOL_TEXTS.noSuchPage(result.pages))
        return done(formatNotes(args.seite, result))
      }),
    AI_TOOL_TEXTS.invalidNoteRead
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
