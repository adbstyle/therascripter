import { z, type ZodType } from 'zod'
import { SEARCH_MAX_QUERY_LENGTH } from '../../shared/search-config'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiAccessObjects } from '../../shared/types/AiAccess'
import type { AiConnection } from '../../shared/types/AiConnection'
import type { AiAccessRepository } from '../db/repositories/AiAccessRepository'
import type { AiConnectionService } from './AiConnectionService'
import {
  formatEntry,
  formatEntryList,
  formatMasterData,
  formatNotes,
  formatSearch
} from './aiReadFormat'
import {
  AI_SEARCH_WAIT_MS,
  type AiLiteratureService,
  type AiWorkSelection
} from './AiLiteratureService'
import {
  ENTRIES_PER_WORK,
  formatLiteratureSearch,
  formatWorkChapter,
  formatWorkList,
  formatWorkOverview,
  formatWorkPlace,
  formatWorkText,
  formatWorkToc
} from './aiLiteratureFormat'
import { createMatcher } from './aiSearch'
import type { AiReadableEntry, AiReadService } from './AiReadService'
import type { AiDecision, AiRequestService } from './AiRequestService'
import type {
  AiAssignmentAction,
  AiAssignmentResult,
  AiEntryChange,
  AiNoteChange,
  AiNoteChangeResult,
  AiNoteResult,
  AiWriteResult,
  AiWriteService,
  RecordChange
} from './AiWriteService'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'
import { MAX_AI_NOTE_LINKS, MAX_NOTE_CHARS } from '../../shared/validation/note-schemas'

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
  literature: Pick<AiLiteratureService, 'works' | 'toc' | 'read' | 'scan' | 'searchResult'>
  writer: Pick<AiWriteService, 'change' | 'changeAssignment' | 'addNote' | 'changeNote'>
  accesses: Pick<AiAccessRepository, 'add' | 'markUnchanged'>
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
  noteSaved: (entries: number, dossiers: number, id: string, stand: string | null) => {
    const parts = [
      ...(entries > 0 ? [plural(entries, 'Eintrag', 'Einträgen')] : []),
      ...(dossiers > 0 ? [plural(dossiers, 'Patientendossier', 'Patientendossiers')] : [])
    ]
    const state = stand === null ? '' : ` Stand: ${stand}.`
    return `Gespeichert: Die Notiz ist mit ${parts.join(' und ')} verknüpft. Die Person kann sie in Therascript bearbeiten und löschen. Notiz-ID: ${id}.${state}`
  },
  noteEntryNotFound: (n: number) =>
    `${REJECTED} Nr. ${n} in eintrag_ids ist kein fertiger Eintrag, den diese Verbindung lesen darf. eintraege_auflisten nennt die lesbaren.`,
  noteDossierNotFound: (n: number) =>
    `${REJECTED} Nr. ${n} in dossier_ids ist kein Patientendossier, das diese Verbindung lesen darf. dossiers_auflisten nennt die lesbaren.`,
  noteEntryReadOnly: (n: number) => noteReadOnly(n, 'eintrag_ids'),
  noteDossierReadOnly: (n: number) => noteReadOnly(n, 'dossier_ids'),
  noteEmpty: `${REJECTED} Die Notiz darf nicht leer sein.`,
  noteTooLong: `${REJECTED} Die Notiz darf höchstens ${MAX_NOTE_CHARS} Zeichen haben.`,
  noteFailed: `${REJECTED} Therascript konnte die Notiz nicht speichern. Bitte später nochmals versuchen.`,
  invalidNote: `${REJECTED} Die Angaben passen nicht zu diesem Werkzeug. text und mindestens eine ID in eintrag_ids oder dossier_ids angeben, je höchstens ${MAX_AI_NOTE_LINKS}.`,
  invalidNoteRead:
    'Die Angaben passen nicht zu diesem Werkzeug. dossier_id angeben; seite ist freiwillig.',
  noNotes: 'Hier gibt es keine Notiz, die diese Verbindung lesen darf.',
  noteChanged: (stand: string) => `Gespeichert: der Text der Notiz. Neuer Stand: ${stand}.`,
  noteUnchanged: 'Nichts geändert: Die Notiz enthält diesen Text bereits.',
  noteNotFound: `${REJECTED} Unter dieser Notiz-ID gibt es keine Notiz, die diese Verbindung lesen darf. notizen_lesen nennt die lesbaren.`,
  noteReadOnly: `${REJECTED} Diese Verbindung darf diese Notiz lesen, aber nicht ändern: dafür braucht sie das Schreibrecht an allen ihren Patientendossiers. ${ASK_FOR_RIGHTS}`,
  noteUnreadable: `${REJECTED} Therascript kann diese Notiz nicht sicher schwärzen und ändert sie deshalb nicht.`,
  noteStale: `${REJECTED} Die Notiz hat sich seit dem Lesen geändert oder der Stand stimmt nicht. Sie mit notizen_lesen neu lesen und die Änderung auf dem neuen Text machen.`,
  notePlaceholder: `${REJECTED} Jeder Platzhalter der Notiz steht für Text, den Therascript erhalten muss: keinen weglassen oder verdoppeln und keine neuen ohne Nummer wie [PERSON] einführen. Kann ein Platzhalter verschiedene Personen bezeichnen, die Sätze mit ihm unverändert und an ihrer Reihenfolge lassen. Sonst kann die Person die Notiz in Therascript selbst bearbeiten.`,
  noteProtected: `${REJECTED} Diese Notiz kann Therascript nicht sicher ändern. Die Person kann sie in Therascript selbst bearbeiten.`,
  invalidNoteChange: `${REJECTED} Die Angaben passen nicht zu diesem Werkzeug. notiz_id, stand und text angeben.`,
  workNotFound:
    'Unter dieser Werk-ID gibt es kein Werk, das diese Verbindung lesen darf. literatur_auflisten nennt die lesbaren.',
  noLiterature:
    'Mit diesem Patientendossier oder seinen Einträgen ist keine Fachliteratur verknüpft.',
  nothingToSearchLiterature:
    'Diese Verbindung kann derzeit keine Fachliteratur lesen. Lesbar ist nur, was die Person in Therascript mit einem freigegebenen Patientendossier oder einem seiner Einträge verknüpft hat.',
  workPending:
    'Therascript bereitet dieses Werk noch auf; sein Text ist noch nicht lesbar. Später nochmals versuchen.',
  workNoText:
    'Dieses Werk ist nicht lesbar: Therascript hat darin keinen Text gefunden oder konnte die Datei nicht verarbeiten.',
  workStale:
    'Der Text dieses Werks hat sich seit dem Lesen geändert; Stellen und Kapitelnummern gelten nicht mehr. Inhaltsverzeichnis oder Suche neu abrufen, Text ohne stand ab Teil 1 neu lesen.',
  noChapters:
    'Dieses Werk hat kein Inhaltsverzeichnis. literatur_durchsuchen mit werk_id findet Textstellen.',
  chaptersPending:
    'Therascript liest das Inhaltsverzeichnis dieses Werks noch ein. Später nochmals versuchen; literatur_durchsuchen mit werk_id findet Textstellen.',
  noSuchChapter: (last: number) => `Dieses Kapitel gibt es nicht. Letzte Nummer: ${last}.`,
  emptyChapter: 'Dieses Kapitel enthält keinen erkannten Text.',
  noSuchPlace: 'An dieser Stelle gibt es in dieser Richtung keinen Text.',
  severalSelections: 'Nur eines von kapitel, stelle oder ganzes_werk angeben.',
  directionWithoutPlace: 'richtung gilt nur zusammen mit stelle.',
  partWithPlace: 'teil passt nicht zu stelle. Mit richtung davor oder danach weiterlesen.',
  selectionWithoutStand:
    'Zu kapitel und stelle gehört stand aus der Antwort, die die Nummer genannt hat.',
  noSuchPart: (last: number) => `Diesen Teil gibt es nicht. Letzter Teil: ${last}.`,
  invalidLiteratureSearch:
    'Die Angaben passen nicht zu diesem Werkzeug. suchtext braucht 2 bis 200 Zeichen mit mindestens einem Buchstaben oder einer Ziffer; dossier_id und werk_id sind freiwillig.'
} as const

/**
 * Antwort samt dem, was sie betrifft, für das Zugriffsprotokoll (#266): jedes
 * Objekt, das die Rechteprüfung bestanden hat und zu dem die Antwort etwas
 * sagt. Nie eine ungeprüfte ID aus den Angaben, das wäre freier Text.
 */
type Answer = AiToolResult & { objects: AiAccessObjects }

const NOTHING: AiAccessObjects = {}
const done = (text: string, objects: AiAccessObjects): Answer => ({
  text,
  isError: false,
  objects
})
const failed = (text: string, objects = NOTHING): Answer => ({ text, isError: true, objects })
const publicIdsOf = (view: AiReadableEntry): string[] =>
  view.dossiers.map((dossier) => dossier.publicId)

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
async function ask(context: AiToolContext): Promise<Answer | null> {
  const decision = await decisionWithin(context.requests.open(context.client).decision)
  if (decision === 'accepted') return null
  if (decision === 'pending') return done(AI_TOOL_TEXTS.pending, NOTHING)
  return failed(AI_TOOL_TEXTS[decision])
}

async function requestConnection(context: AiToolContext): Promise<Answer> {
  const answer = await ask(context)
  if (answer) return answer
  const access = context.connections.dossierAccess(context.client)
  if (!access) return failed(AI_TOOL_TEXTS.withdrawn)
  const writable = access.filter((entry) => entry.canWrite).length
  return done(
    `Die Verbindung mit Therascript besteht. Lesbare Patientendossiers: ${access.length}, davon auch änderbar: ${writable}. dossiers_auflisten nennt ihre Dossier-IDs.`,
    NOTHING
  )
}

/** Die Verbindung dieser KI-Anwendung; ohne sie wird zuerst die Person gefragt. */
async function connected(
  context: AiToolContext
): Promise<{ connection: AiConnection } | { answer: Answer }> {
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

async function listDossiers(context: AiToolContext): Promise<Answer> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const access = context.connections.dossierAccess(context.client)
  if (!access) return failed(AI_TOOL_TEXTS.withdrawn)
  if (access.length === 0) return done(AI_TOOL_TEXTS.noDossiers, NOTHING)
  const lines = access.map(
    (entry) => `- ${entry.publicId}: ${entry.canWrite ? 'lesen und schreiben' : 'lesen'}`
  )
  return done(`Diese Verbindung hat Zugriff auf diese Dossier-IDs:\n${lines.join('\n')}`, {
    dossiers: access.map((entry) => entry.publicId)
  })
}

/**
 * Lesen oder Zuordnen mit Verbindung. `read` ist synchron: nach der Rechteprüfung darf kein
 * `await` mehr kommen (#261).
 */
async function reading(
  context: AiToolContext,
  read: (connectionId: string) => Answer
): Promise<Answer> {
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
): Promise<Answer> {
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
  // Das begrenzende Dossier ist geprüft, sobald `scan` es gefunden hat
  const scope = args.dossier_id !== undefined ? [args.dossier_id] : []
  const current = (): boolean => context.connections.findByClient(context.client)?.id === id
  if (scan === 'cursor-gone') {
    return failed(AI_TOOL_TEXTS.searchCursorGone, current() ? { dossiers: scope } : NOTHING)
  }
  if (!current()) return failed(AI_TOOL_TEXTS.withdrawn)
  const result = context.reader.searchResult(id, scan)
  if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
  if (result.total === 0) {
    return done(args.dossier_id ? AI_TOOL_TEXTS.noEntries : AI_TOOL_TEXTS.nothingToSearch, {
      dossiers: scope
    })
  }
  return done(formatSearch(result), {
    entries: result.hits.map(({ view }) => view.id),
    dossiers: [...scope, ...result.hits.flatMap(({ view }) => publicIdsOf(view))]
  })
}

/**
 * Die Suche wartet auf das Modell; danach wird die Verbindung neu geprüft, und
 * bis zur Antwort kommt kein `await` mehr (#284).
 */
async function searchLiterature(
  context: AiToolContext,
  args: { suchtext: string; dossier_id?: string; werk_id?: string }
): Promise<Answer> {
  // Zuerst: auch das Warten auf den Entscheid zählt
  const deadline = performance.now() + AI_SEARCH_WAIT_MS
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const { id } = found.connection
  const scan = await context.literature.scan(
    id,
    { query: args.suchtext, publicId: args.dossier_id ?? null, workId: args.werk_id ?? null },
    deadline
  )
  if (scan === 'dossier-not-found') return failed(AI_TOOL_TEXTS.dossierNotFound)
  if (scan === 'work-not-found') return failed(AI_TOOL_TEXTS.workNotFound)
  if (context.connections.findByClient(context.client)?.id !== id) {
    return failed(AI_TOOL_TEXTS.withdrawn)
  }
  const result = context.literature.searchResult(id, scan)
  if (result === 'dossier-not-found') return failed(AI_TOOL_TEXTS.dossierNotFound)
  if (result === 'work-not-found') return failed(AI_TOOL_TEXTS.workNotFound)
  const dossiers = args.dossier_id !== undefined ? [args.dossier_id] : []
  if (result.total === 0) {
    const text = args.dossier_id
      ? AI_TOOL_TEXTS.noLiterature
      : AI_TOOL_TEXTS.nothingToSearchLiterature
    return done(text, { dossiers })
  }
  // `works` nur, wo Text des Werks in der Antwort steht
  const objects: AiAccessObjects =
    result.works.length > 0
      ? { dossiers, works: result.works.map((work) => work.id) }
      : { dossiers, workInfos: args.werk_id !== undefined ? [args.werk_id] : [] }
  return done(formatLiteratureSearch(result), objects)
}

interface WorkArgs {
  werk_id: string
  teil?: number
  stand?: string
  kapitel?: number
  stelle?: number
  richtung?: 'davor' | 'danach'
  ganzes_werk?: boolean
}

/** Was gelesen werden soll, oder warum die Angaben nicht zusammenpassen. */
function selectionOf(args: WorkArgs): AiWorkSelection | string {
  const { teil = 1, kapitel, stelle, richtung, ganzes_werk: whole = false, stand } = args
  const chosen = [kapitel !== undefined, stelle !== undefined, whole].filter(Boolean)
  if (chosen.length > 1) return AI_TOOL_TEXTS.severalSelections
  if (richtung !== undefined && stelle === undefined) return AI_TOOL_TEXTS.directionWithoutPlace
  if (args.teil !== undefined && stelle !== undefined) return AI_TOOL_TEXTS.partWithPlace
  // Ohne stand zeigte eine veraltete Nummer still auf anderen Text
  if ((kapitel !== undefined || stelle !== undefined) && !stand) {
    return AI_TOOL_TEXTS.selectionWithoutStand
  }
  if (kapitel !== undefined) return { kind: 'chapter', number: kapitel, teil }
  if (stelle !== undefined) {
    const direction = richtung === 'davor' ? 'before' : richtung === 'danach' ? 'after' : 'around'
    return { kind: 'place', at: stelle, direction }
  }
  return { kind: 'whole', teil, explicit: whole }
}

type WorkResult = ReturnType<AiLiteratureService['read']> | ReturnType<AiLiteratureService['toc']>

/** `works` nur, wo Inhalt des Werks in der Antwort steht. */
function workAnswer(result: WorkResult, id: string): Answer {
  const content: AiAccessObjects = { works: [id] }
  const named: AiAccessObjects = { workInfos: [id] }
  switch (result.kind) {
    case 'toc':
      return done(formatWorkToc(result), content)
    case 'text':
      return done(formatWorkText(result), content)
    case 'chapter':
      return done(formatWorkChapter(result), content)
    case 'place':
      return done(formatWorkPlace(result), content)
    case 'overview':
      return done(formatWorkOverview(result), named)
    case 'not-found':
      return failed(AI_TOOL_TEXTS.workNotFound)
    case 'no-text':
      return failed(
        result.state.text === 'pending' ? AI_TOOL_TEXTS.workPending : AI_TOOL_TEXTS.workNoText,
        named
      )
    case 'stale':
      return failed(AI_TOOL_TEXTS.workStale, named)
    case 'no-such-part':
      return failed(AI_TOOL_TEXTS.noSuchPart(result.last), named)
    case 'chapters-pending':
      return failed(AI_TOOL_TEXTS.chaptersPending, named)
    case 'no-such-page':
      return failed(AI_TOOL_TEXTS.noSuchPage(result.last), named)
    case 'no-chapters':
      return failed(AI_TOOL_TEXTS.noChapters, named)
    case 'no-such-chapter':
      return failed(AI_TOOL_TEXTS.noSuchChapter(result.last), named)
    case 'empty-chapter':
      return failed(AI_TOOL_TEXTS.emptyChapter, named)
    case 'no-such-place':
      return failed(AI_TOOL_TEXTS.noSuchPlace, named)
  }
}

function changeAnswer(result: AiWriteResult, entryId: string): Answer {
  const target: AiAccessObjects = { entries: [entryId] }
  if (result.ok) {
    const { corrections } = result
    const parts = [
      ...(result.title ? ['Titel'] : []),
      ...(result.summary ? ['Zusammenfassung'] : []),
      ...(corrections > 0
        ? [`${corrections} ${corrections === 1 ? 'Korrektur' : 'Korrekturen'} im Transkript`]
        : [])
    ]
    return done(parts.length > 0 ? AI_TOOL_TEXTS.saved(parts) : AI_TOOL_TEXTS.unchanged, target)
  }
  switch (result.reason) {
    case 'not-found':
      return failed(AI_TOOL_TEXTS.changeNotFound)
    case 'unreadable':
      return failed(AI_TOOL_TEXTS.changeUnreadable, target)
    case 'read-only':
      return failed(AI_TOOL_TEXTS.readOnly, target)
    case 'summarizing':
      return failed(AI_TOOL_TEXTS.summarizing, target)
    case 'title-empty':
    case 'summary-empty':
      return failed(AI_TOOL_TEXTS.empty, target)
    case 'title-too-long':
      return failed(AI_TOOL_TEXTS.titleTooLong, target)
    case 'summary-too-long':
      return failed(AI_TOOL_TEXTS.summaryTooLong, target)
    case 'placeholder':
      return failed(AI_TOOL_TEXTS.placeholder, target)
    case 'failed':
      return failed(AI_TOOL_TEXTS.saveFailed, target)
    case 'uncertain':
      return failed(AI_TOOL_TEXTS.saveUncertain, target)
    case 'text-not-found':
      return failed(AI_TOOL_TEXTS.textNotFound((result.index ?? 0) + 1), target)
    case 'ambiguous':
      return failed(AI_TOOL_TEXTS.ambiguous((result.index ?? 0) + 1), target)
    case 'overlap':
      return failed(AI_TOOL_TEXTS.overlap((result.index ?? 0) + 1), target)
    case 'structure':
      return failed(
        AI_TOOL_TEXTS.structure(result.index === null ? null : result.index + 1),
        target
      )
    case 'protected':
    case 'not-editable':
      return failed(AI_TOOL_TEXTS.protectedPlace, target)
  }
}

async function changeEntry(
  context: AiToolContext,
  args: AiEntryChange & { eintrag_id: string },
  record: RecordChange
): Promise<Answer> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const { id } = found.connection
  // Der offene Editor speichert zuerst; ab hier kein `await` mehr (#263)
  await context.flushEdits()
  if (context.connections.findByClient(context.client)?.id !== id) {
    return failed(AI_TOOL_TEXTS.withdrawn)
  }
  return changeAnswer(context.writer.change(id, args.eintrag_id, args, record), args.eintrag_id)
}

/** Nur Texte nach bestandener Prüfung nennen die Dossier-ID, Ablehnungen nie. */
function assignmentAnswer(
  result: AiAssignmentResult,
  action: AiAssignmentAction,
  publicId: string,
  entryId: string
): Answer {
  const assign = action === 'assign'
  const target: AiAccessObjects = { entries: [entryId], dossiers: [publicId] }
  switch (result) {
    case 'changed':
      return done((assign ? AI_TOOL_TEXTS.assigned : AI_TOOL_TEXTS.unassigned)(publicId), target)
    case 'unchanged':
      return done(
        (assign ? AI_TOOL_TEXTS.alreadyAssigned : AI_TOOL_TEXTS.notAssigned)(publicId),
        target
      )
    case 'entry-not-found':
      return failed(AI_TOOL_TEXTS.assignEntryNotFound)
    case 'dossier-not-found':
      return failed(AI_TOOL_TEXTS.assignDossierNotFound)
    case 'dossier-read-only':
      return failed(AI_TOOL_TEXTS.dossierReadOnly, target)
    case 'entry-read-only':
      return failed(AI_TOOL_TEXTS.assignReadOnly, target)
    case 'last-writable':
      return failed(AI_TOOL_TEXTS.lastWritable, target)
    case 'failed':
      return failed(AI_TOOL_TEXTS.assignFailed)
  }
}

/** `checked`: die verlangten Verknüpfungen; gültig erst, wenn alle lesbar sind. */
function noteAnswer(result: AiNoteResult, checked: AiAccessObjects): Answer {
  // Eine gespeicherte Notiz hat `record` bereits protokolliert
  if (result.ok) {
    const { entries, dossiers, id, stand } = result
    return done(AI_TOOL_TEXTS.noteSaved(entries, dossiers, id, stand), checked)
  }
  switch (result.reason) {
    case 'entry-not-found':
      return failed(AI_TOOL_TEXTS.noteEntryNotFound(result.index + 1))
    case 'dossier-not-found':
      return failed(AI_TOOL_TEXTS.noteDossierNotFound(result.index + 1))
    case 'entry-read-only':
      return failed(AI_TOOL_TEXTS.noteEntryReadOnly(result.index + 1), checked)
    case 'dossier-read-only':
      return failed(AI_TOOL_TEXTS.noteDossierReadOnly(result.index + 1), checked)
    case 'empty':
      return failed(AI_TOOL_TEXTS.noteEmpty, checked)
    case 'too-long':
      return failed(AI_TOOL_TEXTS.noteTooLong, checked)
    case 'failed':
      return failed(AI_TOOL_TEXTS.noteFailed)
  }
}

function noteChangeAnswer(result: AiNoteChangeResult, noteId: string): Answer {
  const target: AiAccessObjects = { notes: [noteId] }
  if (result.ok) {
    return done(
      result.changed ? AI_TOOL_TEXTS.noteChanged(result.stand) : AI_TOOL_TEXTS.noteUnchanged,
      target
    )
  }
  switch (result.reason) {
    case 'not-found':
      return failed(AI_TOOL_TEXTS.noteNotFound)
    case 'read-only':
      return failed(AI_TOOL_TEXTS.noteReadOnly, target)
    case 'unreadable':
      return failed(AI_TOOL_TEXTS.noteUnreadable, target)
    case 'stale':
      return failed(AI_TOOL_TEXTS.noteStale, target)
    case 'empty':
      return failed(AI_TOOL_TEXTS.noteEmpty, target)
    case 'too-long':
      return failed(AI_TOOL_TEXTS.noteTooLong, target)
    case 'placeholder':
      return failed(AI_TOOL_TEXTS.notePlaceholder, target)
    case 'protected':
      return failed(AI_TOOL_TEXTS.noteProtected, target)
    case 'failed':
      return failed(AI_TOOL_TEXTS.saveFailed, target)
  }
}

async function changeNote(
  context: AiToolContext,
  args: { notiz_id: string; stand: string; text: string },
  record: RecordChange
): Promise<Answer> {
  const found = await connected(context)
  if ('answer' in found) return found.answer
  const { id } = found.connection
  // Die offene Notiz speichert zuerst; ab hier kein `await` mehr (#265 AK 13)
  await context.flushEdits()
  if (context.connections.findByClient(context.client)?.id !== id) {
    return failed(AI_TOOL_TEXTS.withdrawn)
  }
  const change: AiNoteChange = { noteId: args.notiz_id, stand: args.stand, text: args.text }
  return noteChangeAnswer(context.writer.changeNote(id, change, record), args.notiz_id)
}

export interface AiToolHandler {
  args: ZodType<object>
  /** Antwort, wenn die Angaben nicht passen. */
  invalid: string
  run(context: AiToolContext, args: unknown, record: RecordChange): Promise<Answer>
}

function tool<T extends object>(
  args: ZodType<T>,
  run: (context: AiToolContext, args: T, record: RecordChange) => Promise<Answer>,
  invalid: string = AI_TOOL_TEXTS.invalidArguments
): AiToolHandler {
  return { args, invalid, run: (context, parsed, record) => run(context, parsed as T, record) }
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
const workId = z.string().trim().toLowerCase().min(1).max(64)
const workStand = z.string().trim().max(16).optional()
const noteTarget = z.object({ dossier_id: dossierId, seite: page }).strict()
const noteChange = z
  .object({ notiz_id: entryId, stand: z.string().trim().max(64), text: written })
  .strict()

/** Kein flushEdits: es wird kein Text geschrieben. */
const assignmentTool = (action: AiAssignmentAction): AiToolHandler =>
  tool(
    assignment,
    (context, args, record) =>
      reading(context, (connectionId) =>
        assignmentAnswer(
          context.writer.changeAssignment(
            connectionId,
            args.eintrag_id,
            args.dossier_id,
            action,
            record
          ),
          action,
          args.dossier_id,
          args.eintrag_id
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
        ? done(formatMasterData(args.dossier_id, data), { dossiers: [args.dossier_id] })
        : failed(AI_TOOL_TEXTS.dossierNotFound)
    })
  ),
  eintraege_auflisten: tool(
    z.object({ dossier_id: dossierId, seite: page }).strict(),
    (context, args) =>
      reading(context, (connectionId) => {
        const result = context.reader.entries(connectionId, args.dossier_id, args.seite)
        if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
        const dossier = { dossiers: [args.dossier_id] }
        if (result.total === 0) return done(AI_TOOL_TEXTS.noEntries, dossier)
        if (args.seite > result.pages) {
          return failed(AI_TOOL_TEXTS.noSuchPage(result.pages), dossier)
        }
        return done(formatEntryList(args.dossier_id, args.seite, result), {
          ...dossier,
          entries: result.items.map((item) => item.id)
        })
      })
  ),
  eintrag_lesen: tool(z.object({ eintrag_id: entryId, seite: page }).strict(), (context, args) =>
    reading(context, (connectionId) => {
      const view = context.reader.entry(connectionId, args.eintrag_id)
      if (!view) return failed(AI_TOOL_TEXTS.entryNotFound)
      const entry = { entries: [args.eintrag_id] }
      if (!view.readable) return failed(AI_TOOL_TEXTS.entryUnreadable, entry)
      const text = formatEntry(view, args.seite)
      return typeof text === 'string'
        ? done(text, { ...entry, dossiers: publicIdsOf(view) })
        : failed(AI_TOOL_TEXTS.noSuchPage(text.lastPage), entry)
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
    (context, args, record) =>
      reading(context, (connectionId) => {
        const entryIds = args.eintrag_ids ?? []
        const publicIds = args.dossier_ids ?? []
        return noteAnswer(
          context.writer.addNote(connectionId, { text: args.text, entryIds, publicIds }, record),
          { entries: entryIds, dossiers: publicIds }
        )
      }),
    AI_TOOL_TEXTS.invalidNote
  ),
  notizen_lesen: tool(
    noteTarget,
    (context, args) =>
      reading(context, (connectionId) => {
        const result = context.reader.notes(connectionId, args.dossier_id, args.seite)
        if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
        const asked: AiAccessObjects = { dossiers: [args.dossier_id] }
        if (result.total === 0) return done(AI_TOOL_TEXTS.noNotes, asked)
        if (args.seite > result.pages) {
          return failed(AI_TOOL_TEXTS.noSuchPage(result.pages), asked)
        }
        // Auch bei zurückgehaltenem Text gehen Datum und IDs hinaus
        return done(formatNotes(args.seite, result), {
          notes: result.items.map((note) => note.id),
          dossiers: [args.dossier_id, ...result.items.flatMap((note) => note.publicIds)]
        })
      }),
    AI_TOOL_TEXTS.invalidNoteRead
  ),
  notiz_aendern: tool(noteChange, changeNote, AI_TOOL_TEXTS.invalidNoteChange),
  literatur_auflisten: tool(
    z.object({ dossier_id: dossierId, seite: page }).strict(),
    (context, args) =>
      reading(context, (connectionId) => {
        const result = context.literature.works(connectionId, args.dossier_id, args.seite)
        if (!result) return failed(AI_TOOL_TEXTS.dossierNotFound)
        const asked: AiAccessObjects = { dossiers: [args.dossier_id] }
        if (result.total === 0) return done(AI_TOOL_TEXTS.noLiterature, asked)
        if (args.seite > result.pages) {
          return failed(AI_TOOL_TEXTS.noSuchPage(result.pages), asked)
        }
        return done(formatWorkList(args.dossier_id, args.seite, result), {
          ...asked,
          entries: result.items.flatMap((work) => work.entries.slice(0, ENTRIES_PER_WORK)),
          workInfos: result.items.map((work) => work.id)
        })
      })
  ),
  literatur_inhaltsverzeichnis: tool(
    z.object({ werk_id: workId, seite: page, stand: workStand }).strict(),
    (context, args) =>
      reading(context, (connectionId) => {
        const stand = args.stand ?? null
        const result = context.literature.toc(connectionId, args.werk_id, args.seite, stand)
        return workAnswer(result, args.werk_id)
      })
  ),
  literatur_lesen: tool(
    z
      .object({
        werk_id: workId,
        teil: z.number().int().min(1).optional(),
        stand: workStand,
        kapitel: z.number().int().min(1).optional(),
        stelle: z.number().int().min(0).optional(),
        richtung: z.enum(['davor', 'danach']).optional(),
        ganzes_werk: z.boolean().optional()
      })
      .strict(),
    (context, args) => {
      const selection = selectionOf(args)
      if (typeof selection === 'string') return Promise.resolve(failed(selection))
      return reading(context, (connectionId) => {
        const stand = args.stand ?? null
        const result = context.literature.read(connectionId, args.werk_id, selection, stand)
        return workAnswer(result, args.werk_id)
      })
    }
  ),
  literatur_durchsuchen: tool(
    z
      .object({
        suchtext: searchText,
        dossier_id: dossierId.optional(),
        werk_id: workId.optional()
      })
      .strict(),
    searchLiterature,
    AI_TOOL_TEXTS.invalidLiteratureSearch
  )
}

/** Prüfung der Angaben, Einrichtung, Ausführung. */
async function answerTool(
  context: AiToolContext,
  handler: AiToolHandler,
  args: Record<string, unknown>,
  record: RecordChange
): Promise<Answer> {
  const parsed = handler.args.safeParse(args)
  if (!parsed.success) return failed(handler.invalid)
  if (!context.setupComplete()) return failed(AI_TOOL_TEXTS.notSetUp)
  return handler.run(context, parsed.data, record)
}

/**
 * Die einzige Stelle, die ins Zugriffsprotokoll schreibt (#266): genau eine
 * Zeile pro Aufruf, bevor die Antwort hinausgeht.
 */
export async function callAiTool(
  context: AiToolContext,
  tool: string,
  args: Record<string, unknown>
): Promise<AiToolResult> {
  // Der Name ist freier Text der KI-Anwendung und kommt nie ins Protokoll (#266 PC 1)
  if (!Object.hasOwn(AI_TOOL_HANDLERS, tool)) {
    return { text: AI_TOOL_TEXTS.unknownTool, isError: true }
  }
  /** null: ohne Verbindung gibt es kein Protokoll. */
  const log = (objects: AiAccessObjects, changed: boolean): number | null => {
    const connection = context.connections.findByClient(context.client)
    return connection ? context.accesses.add(connection.id, tool, objects, changed) : null
  }
  let recorded = false
  const record: RecordChange = (objects) => {
    const access = log(objects, true)
    if (access === null) throw new Error('Verbindung fehlt')
    recorded = true
    return () => context.accesses.markUnchanged(access)
  }
  let answer: Answer
  try {
    answer = await answerTool(context, AI_TOOL_HANDLERS[tool], args, record)
  } catch (error) {
    if (!recorded) log(NOTHING, false)
    throw error
  }
  const { text, isError, objects } = answer
  // Ab hier kein `await`: ohne Protokollzeile geht kein Inhalt hinaus (#266 AK 1)
  if (!recorded && log(objects, false) === null) {
    if (Object.values(objects).some((ids) => ids.length > 0)) {
      return { text: AI_TOOL_TEXTS.withdrawn, isError: true }
    }
  }
  return { text, isError }
}
