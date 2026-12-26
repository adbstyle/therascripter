import type Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { AiReadRepository } from '../db/repositories/AiReadRepository'
import { notifyExportOutdated } from '../services/ChangeEvents'
import { SessionDossierService } from '../services/SessionDossierService'
import { SessionService } from '../services/SessionService'
import { writeFileAtomic } from '../utils/file-ops'
import type { EntityMap, PlaceholderSnapshot, UpdateSessionInput } from '../../shared/types'
import { countWords } from '../../shared/utils/countWords'
import { tiptapToText } from '../../shared/utils/tiptapToText'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'
import { mergeSnapshot, restoreField } from './aiFieldRestore'
import { cleanText, staysRedacted, type Redactor } from './aiRedaction'
import type { AiReadService } from './AiReadService'
import {
  normalizeLines,
  patchTranscript,
  TRANSCRIPT_TEXT,
  type Correction,
  type PatchProblem
} from './aiTranscriptPatch'
import { describeError } from './describeError'

/**
 * Was eine KI-Anwendung ändern (#263) und zuordnen (#264) darf. Vollständig synchron: zwischen
 * Rechteprüfung, Abgleich mit dem gelesenen Text und Speichern liegt nie ein
 * `await`. Ein Aufruf gilt ganz oder gar nicht.
 */

export interface AiEntryChange {
  titel?: string
  zusammenfassung?: string
  korrekturen?: Correction[]
}

export type AiWriteResult =
  | { ok: true; title: boolean; summary: boolean; corrections: number }
  | {
      ok: false
      reason:
        | 'not-found'
        | 'read-only'
        | 'unreadable'
        | 'summarizing'
        | 'title-empty'
        | 'summary-empty'
        | 'title-too-long'
        | 'summary-too-long'
        | 'placeholder'
        | 'failed'
        | 'uncertain'
    }
  | { ok: false; reason: PatchProblem; index: number | null }

export type AiAssignmentAction = 'assign' | 'unassign'
export type AiAssignmentResult =
  | 'changed'
  | 'unchanged'
  | 'entry-not-found'
  | 'dossier-not-found'
  | 'dossier-read-only'
  | 'entry-read-only'
  | 'last-writable'
  | 'failed'

interface Field {
  /** Was die KI-Anwendung schickt und was sie gelesen hat, gleich normalisiert. */
  next: string
  /** null: Titel, sie liest ihn nie. */
  shown: string | null
  /** Gespeicherter Text; null: Titel, daraus wird nichts übernommen. */
  previous: string | null
  snapshot: PlaceholderSnapshot | null
  /** Was die KI-Anwendung im Eintrag sonst noch liest (Transkript); null: Titel. */
  elsewhere: string | null
  max: number
  redact: Redactor
  entityMap: EntityMap | null
}

/**
 * Titel oder Zusammenfassung zum Speichern. Ob der neue Text dem gespeicherten
 * gleicht, wird nie geprüft und seine Länge nur so, wie er geschickt wurde:
 * beides verriete, was hinter einem Platzhalter steht.
 */
function rewriteField(
  field: Field
):
  | 'unchanged'
  | 'empty'
  | 'too-long'
  | 'placeholder'
  | 'protected'
  | { text: string; snapshot: PlaceholderSnapshot | null } {
  const { next, shown, previous, redact } = field
  if (!next) return 'empty'
  // Unverändert zurückgeschickt: nicht schreiben
  if (next === shown) return 'unchanged'
  if (next.length > field.max) return 'too-long'
  const restored = restoreField(
    redact.trace(previous ?? ''),
    next,
    field.elsewhere === null ? null : redact.trace(field.elsewhere),
    field.snapshot
  )
  if (restored === null) return 'placeholder'
  const { text, spans } = restored
  if (!staysRedacted(redact, text, spans)) return 'protected'
  return { text, snapshot: mergeSnapshot(text, previous, field.snapshot, field.entityMap) }
}

export class AiWriteService {
  private repository: AiReadRepository
  private sessions: SessionService
  private assignments: SessionDossierService

  constructor(
    private db: Database.Database,
    private reader: AiReadService,
    private onSaved: (sessionId: string) => void
  ) {
    this.repository = new AiReadRepository(db)
    this.sessions = new SessionService(db)
    this.assignments = new SessionDossierService(db)
  }

  /**
   * Zuordnen oder lösen (#264). Keine äussere Transaktion: das Lösen leert den
   * WAL. Ein verborgenes Dossier darf keine Antwort beeinflussen, auch nicht,
   * wenn der Eintrag dort noch läge. Die Reihenfolge der Prüfungen nicht ändern.
   */
  changeAssignment(
    connectionId: string,
    entryId: string,
    publicId: string,
    action: AiAssignmentAction
  ): AiAssignmentResult {
    try {
      if (!this.repository.entry(connectionId, entryId)) return 'entry-not-found'
      const target = this.repository.dossier(connectionId, publicId)
      if (!target) return 'dossier-not-found'
      if (!target.canWrite) return 'dossier-read-only'
      const writable = this.repository.writableDossierIds(connectionId, entryId)
      if (writable.includes(target.id) === (action === 'assign')) return 'unchanged'
      if (action === 'assign' && writable.length === 0) return 'entry-read-only'
      if (action === 'unassign' && writable.length < 2) return 'last-writable'
      return this.assignments[action](entryId, target.id).ok ? 'changed' : 'failed'
    } catch (error) {
      console.error(`[AI] Zuordnung nicht geändert: ${describeError(error)}`)
      return 'failed'
    }
  }

  change(connectionId: string, entryId: string, change: AiEntryChange): AiWriteResult {
    const source = this.reader.editable(connectionId, entryId)
    if (!source) return { ok: false, reason: 'not-found' }
    // Erst nach dem Lesen: nie verraten, dass es einen unsichtbaren Eintrag gibt
    if (this.repository.writableDossierIds(connectionId, entryId).length === 0) {
      return { ok: false, reason: 'read-only' }
    }
    if (!source.readable) return { ok: false, reason: 'unreadable' }
    const { titel, zusammenfassung, korrekturen } = change
    if (
      (titel !== undefined || zusammenfassung !== undefined) &&
      this.repository.isSummarizing(entryId)
    ) {
      return { ok: false, reason: 'summarizing' }
    }

    const session = this.sessions.getSession(entryId)!
    const { row, redact } = source
    const input: UpdateSessionInput = {}

    if (titel !== undefined) {
      // Die KI-Anwendung kennt keinen Titel: nichts übernehmen, nicht mit dem gespeicherten
      // vergleichen. Ein Platzhalter meint, was er heute im Eintrag bedeutet.
      const field = rewriteField({
        next: cleanText(titel).replace(/\s+/g, ' ').trim(),
        shown: null,
        previous: null,
        snapshot: session.titleEntitySnapshot ?? null,
        elsewhere: null,
        max: MAX_TITLE_CHARS,
        redact,
        entityMap: session.entityMap
      })
      if (typeof field === 'string') {
        if (field === 'protected') return { ok: false, reason: field, index: null }
        if (field === 'placeholder') return { ok: false, reason: field }
        if (field !== 'unchanged') return { ok: false, reason: `title-${field}` }
      } else {
        input.title = field.text
        input.titleEntitySnapshot = field.snapshot
      }
    }

    if (zusammenfassung !== undefined) {
      const field = rewriteField({
        next: normalizeLines(zusammenfassung).trim(),
        shown: normalizeLines(source.summary ?? '').trim(),
        previous: row.summary,
        snapshot: session.summaryEntitySnapshot ?? null,
        elsewhere: tiptapToText(source.document, TRANSCRIPT_TEXT),
        max: MAX_SUMMARY_CHARS,
        redact,
        entityMap: session.entityMap
      })
      if (typeof field === 'string') {
        if (field === 'protected') return { ok: false, reason: field, index: null }
        if (field === 'placeholder') return { ok: false, reason: field }
        if (field !== 'unchanged') return { ok: false, reason: `summary-${field}` }
      } else {
        input.summary = field.text
        input.summaryModelId = null
        input.summaryEntitySnapshot = field.snapshot
      }
    }

    let patched: string | null = null
    let corrections = 0
    if (korrekturen) {
      const result = patchTranscript(source.document, redact, korrekturen)
      if (!result.ok) return { ok: false, reason: result.problem, index: result.index }
      if (result.changed > 0) {
        corrections = result.changed
        patched = JSON.stringify(result.document)
        // Unverändert, hebt aber search_rev: die Suche liest das Transkript neu
        input.entityMap = session.entityMap
        input.wordCount = countWords(result.document)
      }
    }

    const title = input.title !== undefined
    const summary = input.summary !== undefined
    if (!title && !summary && patched === null) {
      return { ok: true, title, summary, corrections }
    }

    const failure = this.save(entryId, input, row.anonymizedPath!, patched)
    if (failure) return { ok: false, reason: failure }
    // In der kopierten Datei stehen Zusammenfassung und Transkript, nie der Titel
    if (summary || patched !== null) notifyExportOutdated('sessionIds', [entryId])
    this.onSaved(entryId)
    return { ok: true, title, summary, corrections }
  }

  /** Erst die Datenbank, als letzter Schritt der Transaktion die Datei. */
  private save(
    entryId: string,
    input: UpdateSessionInput,
    path: string,
    document: string | null
  ): 'failed' | 'uncertain' | null {
    let before: string | null = null
    let replaced = false
    try {
      if (document !== null) before = readFileSync(path, 'utf-8')
      this.db.transaction(() => {
        this.sessions.updateSession(entryId, input)
        if (document !== null) {
          writeFileAtomic(path, document)
          replaced = true
        }
      })()
      return null
    } catch (error) {
      console.error(`[AI] Änderung nicht gespeichert: ${describeError(error)}`)
      if (replaced && before !== null) {
        try {
          writeFileAtomic(path, before)
        } catch {
          return 'uncertain'
        }
      }
      return 'failed'
    }
  }
}
