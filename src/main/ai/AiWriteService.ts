import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { BlocklistRepository } from '../db/repositories/BlocklistRepository'
import { NoteRepository, storedContent } from '../db/repositories/NoteRepository'
import { AiReadRepository } from '../db/repositories/AiReadRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import {
  notifyDossiersChanged,
  notifyExportOutdated,
  notifyNotesChanged
} from '../services/ChangeEvents'
import { SessionDossierService } from '../services/SessionDossierService'
import { SessionService } from '../services/SessionService'
import { writeFileAtomic } from '../utils/file-ops'
import type { AiAccessObjects } from '../../shared/types/AiAccess'
import type { EntityMap, PlaceholderSnapshot, UpdateSessionInput } from '../../shared/types'
import { countWords } from '../../shared/utils/countWords'
import type { NoteContentInput } from '../../shared/utils/noteDocument'
import { tiptapToText } from '../../shared/utils/tiptapToText'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'
import { MAX_NOTE_CHARS } from '../../shared/validation/note-schemas'
import {
  keepsHidden,
  mergeSnapshot,
  replacesOnly,
  restoreChips,
  restoreField
} from './aiFieldRestore'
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
import { createNoteRedactor, noteStand } from './noteRedaction'

/**
 * Was eine KI-Anwendung ändern (#263), zuordnen (#264), als Notiz ablegen und an Notizen ändern (#265) darf. Vollständig synchron: zwischen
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

export interface AiNoteInput {
  text: string
  entryIds: string[]
  publicIds: string[]
}

export interface AiNoteChange {
  noteId: string
  /** Wie `notizen_lesen` ihn genannt hat. */
  stand: string
  text: string
}

export type AiNoteChangeResult =
  /** `stand`: der neue; `changed` false: der Text war schon so. */
  | { ok: true; changed: boolean; stand: string }
  | {
      ok: false
      reason:
        | 'not-found'
        | 'read-only'
        | 'unreadable'
        | 'stale'
        | 'empty'
        | 'too-long'
        | 'placeholder'
        | 'protected'
        | 'failed'
    }

export type AiNoteResult =
  /** `stand` null: die Notiz lässt sich nicht sicher schwärzen. */
  | { ok: true; id: string; stand: string | null; entries: number; dossiers: number }
  | { ok: false; reason: 'empty' | 'too-long' | 'failed' }
  | {
      ok: false
      reason: 'entry-not-found' | 'dossier-not-found' | 'entry-read-only' | 'dossier-read-only'
      /** Stelle in der Liste, wie sie geschickt wurde. */
      index: number
    }

/**
 * Protokolliert unmittelbar vor dem Speichern (#266); wirft, wenn das nicht geht.
 * Das Ergebnis nimmt «geändert» zurück, nur wenn sicher nichts gespeichert ist.
 */
export type RecordChange = (objects: AiAccessObjects) => () => void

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
  private notes: NoteRepository

  constructor(
    private db: Database.Database,
    private reader: AiReadService,
    private onSaved: (sessionId: string) => void
  ) {
    this.repository = new AiReadRepository(db)
    this.sessions = new SessionService(db)
    this.assignments = new SessionDossierService(db)
    this.notes = new NoteRepository(db)
  }

  /**
   * Notiz ablegen (#265): nur, wenn alle Verknüpfungen änderbar sind, sonst
   * nichts. Ohne verlangtes Patientendossier kommt sie in die änderbaren
   * Dossiers ihrer Einträge. Verborgen und unbekannt antworten gleich. Die Reihenfolge der
   * Prüfungen nicht ändern: erst alle lesbar, dann alle änderbar.
   */
  addNote(connectionId: string, note: AiNoteInput, record: RecordChange): AiNoteResult {
    try {
      const { entryIds, publicIds } = note
      let index = entryIds.findIndex((id) => !this.repository.entry(connectionId, id))
      if (index >= 0) return { ok: false, reason: 'entry-not-found', index }
      const dossiers = publicIds.map((id) => this.repository.dossier(connectionId, id))
      index = dossiers.indexOf(null)
      if (index >= 0) return { ok: false, reason: 'dossier-not-found', index }
      index = entryIds.findIndex(
        (id) => this.repository.writableDossierIds(connectionId, id).length === 0
      )
      if (index >= 0) return { ok: false, reason: 'entry-read-only', index }
      index = dossiers.findIndex((dossier) => !dossier!.canWrite)
      if (index >= 0) return { ok: false, reason: 'dossier-read-only', index }
      // Erst nach dem Normalisieren messen: Ligaturen verlängern den Text
      const text = normalizeLines(note.text).trim()
      if (!text) return { ok: false, reason: 'empty' }
      if (text.length > MAX_NOTE_CHARS) return { ok: false, reason: 'too-long' }
      const sessions = [...new Set(entryIds)]
      const linked = [
        ...new Set(
          dossiers.length > 0
            ? dossiers.map((dossier) => dossier!.id)
            : sessions.flatMap((id) => this.repository.writableDossierIds(connectionId, id))
        )
      ]
      const id = randomUUID()
      const undo = record({ entries: sessions, dossiers: publicIds, notes: [id] })
      try {
        // Von der KI-Anwendung selbst geschrieben: bleibt für sie lesbar
        this.notes.insert(id, text, linked, sessions, { unchecked: false })
      } catch (error) {
        undo()
        throw error
      }
      notifyNotesChanged()
      notifyDossiersChanged()
      return {
        ok: true,
        id,
        stand: this.standOf(id),
        entries: sessions.length,
        dossiers: linked.length
      }
    } catch (error) {
      console.error(`[AI] Notiz nicht gespeichert: ${describeError(error)}`)
      return { ok: false, reason: 'failed' }
    }
  }

  /**
   * Den ganzen Text einer Notiz ersetzen (#265 AK 10/13). Nur mit Schreibrecht
   * auf ALLE ihre Patientendossiers und auf dem Stand, den die KI-Anwendung
   * gelesen hat. Verdeckter Klartext und die Originale der Platzhalter werden
   * wieder eingesetzt oder die Änderung abgelehnt, nie überschrieben. Ob sich etwas ändert und wie lang der Text
   * ist, wird nur an dem geprüft, was geschickt und gelesen wurde.
   */
  changeNote(connectionId: string, change: AiNoteChange, record: RecordChange): AiNoteChangeResult {
    const { noteId } = change
    const access = this.repository.noteAccess(connectionId, noteId)
    if (!access) return { ok: false, reason: 'not-found' }
    if (!access.canWrite) return { ok: false, reason: 'read-only' }
    const { text: stored, rev } = this.repository.note(noteId)
    let redact: Redactor
    try {
      redact = this.noteRedactor(noteId)
    } catch (error) {
      console.error(`[AI] Notiz nicht lesbar: ${describeError(error)}`)
      return { ok: false, reason: 'unreadable' }
    }
    const read = redact(stored)
    if (change.stand !== noteStand(rev, read)) return { ok: false, reason: 'stale' }

    const next = normalizeLines(change.text).trim()
    const shown = normalizeLines(read).trim()
    const field = rewriteField({
      next,
      shown,
      previous: stored,
      snapshot: null,
      elsewhere: null,
      // Die geschwärzte Fassung kann länger sein als die gespeicherte: was
      // gelesen wurde, darf zurückkommen
      max: Math.max(MAX_NOTE_CHARS, shown.length),
      redact,
      entityMap: null
    })
    if (field === 'unchanged') return { ok: true, changed: false, stand: change.stand }
    if (typeof field === 'string') return { ok: false, reason: field }
    const old = redact.trace(stored)
    if (!replacesOnly(old)) return { ok: false, reason: 'protected' }
    if (!keepsHidden(old, next)) return { ok: false, reason: 'placeholder' }

    const { document, entityMap } = storedContent(this.notes.find(noteId)!)
    let input: NoteContentInput = { text: field.text }
    if (document) {
      const restored = restoreChips(document, field.text)
      if (!restored) return { ok: false, reason: 'placeholder' }
      input = { document: restored, entityMap: entityMap ?? {} }
    }

    const undo = record({ notes: [noteId] })
    try {
      this.notes.updateContent(noteId, input, 'keep')
    } catch (error) {
      console.error(`[AI] Notiz nicht geändert: ${describeError(error)}`)
      undo()
      return { ok: false, reason: 'failed' }
    }
    checkpointAfterDelete(this.db, 'AiWriteService')
    notifyExportOutdated('noteIds', [noteId])
    notifyNotesChanged()
    const saved = this.repository.note(noteId)
    return { ok: true, changed: true, stand: noteStand(saved.rev, redact(saved.text)) }
  }

  private noteRedactor(noteId: string): Redactor {
    return createNoteRedactor(this.db, noteId, new BlocklistRepository(this.db).findAll())
  }

  /** Nach dem Speichern; wirft nie, die Notiz ist schon abgelegt. */
  private standOf(noteId: string): string | null {
    try {
      const { text, rev } = this.repository.note(noteId)
      return noteStand(rev, this.noteRedactor(noteId)(text))
    } catch (error) {
      console.error(`[AI] Notiz nicht lesbar: ${describeError(error)}`)
      return null
    }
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
    action: AiAssignmentAction,
    record: RecordChange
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
      // Eine Ausnahme nimmt die Zeile nicht zurück: sie kann nach dem COMMIT entstanden sein
      const undo = record({ entries: [entryId], dossiers: [publicId] })
      if (this.assignments[action](entryId, target.id).ok) return 'changed'
      undo()
      return 'failed'
    } catch (error) {
      console.error(`[AI] Zuordnung nicht geändert: ${describeError(error)}`)
      return 'failed'
    }
  }

  change(
    connectionId: string,
    entryId: string,
    change: AiEntryChange,
    record: RecordChange
  ): AiWriteResult {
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

    const undo = record({ entries: [entryId] })
    const failure = this.save(entryId, input, row.anonymizedPath!, patched)
    if (failure) {
      // «uncertain» bleibt als Änderung stehen
      if (failure === 'failed') undo()
      return { ok: false, reason: failure }
    }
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
