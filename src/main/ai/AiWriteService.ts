import type Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { AiReadRepository } from '../db/repositories/AiReadRepository'
import { notifyExportOutdated } from '../services/ChangeEvents'
import { SessionService } from '../services/SessionService'
import { writeFileAtomic } from '../utils/file-ops'
import type { UpdateSessionInput } from '../../shared/types'
import { countWords } from '../../shared/utils/countWords'
import { MAX_SUMMARY_CHARS, MAX_TITLE_CHARS } from '../../shared/validation/summary-schemas'
import { mergeSnapshot, restoreField } from './aiFieldRestore'
import { cleanText, staysRedacted } from './aiRedaction'
import type { AiReadService } from './AiReadService'
import { patchTranscript, type Correction, type PatchProblem } from './aiTranscriptPatch'
import { describeError } from './describeError'

/**
 * Was eine KI-Anwendung ändern darf (#263). Vollständig synchron: zwischen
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

export class AiWriteService {
  private repository: AiReadRepository
  private sessions: SessionService

  constructor(
    private db: Database.Database,
    private reader: AiReadService,
    private onSaved: (sessionId: string) => void
  ) {
    this.repository = new AiReadRepository(db)
    this.sessions = new SessionService(db)
  }

  change(connectionId: string, entryId: string, change: AiEntryChange): AiWriteResult {
    const source = this.reader.editable(connectionId, entryId)
    if (!source) return { ok: false, reason: 'not-found' }
    // Erst nach dem Lesen: nie verraten, dass es einen unsichtbaren Eintrag gibt
    if (!this.repository.canWrite(connectionId, entryId)) {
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
      const next = cleanText(titel).replace(/\s+/g, ' ').trim()
      if (!next) return { ok: false, reason: 'title-empty' }
      // Unverändert zurückgeschickt: nicht schreiben, so bleibt ein PDF-Dateiname
      if (next !== source.title) {
        // Den Dateinamen eines PDFs kennt die KI-Anwendung nicht
        const previous = row.type === 'pdf' && !row.titleReplaced ? null : row.title
        const restored = restoreField(redact.trace(previous ?? ''), next)
        if (restored === null) return { ok: false, reason: 'placeholder' }
        const { text: title, spans } = restored
        if (!staysRedacted(redact, title, spans)) {
          return { ok: false, reason: 'protected', index: null }
        }
        if (title.length > MAX_TITLE_CHARS) return { ok: false, reason: 'title-too-long' }
        if (title !== row.title) {
          input.title = title
          input.titleEntitySnapshot = mergeSnapshot(
            title,
            previous,
            session.titleEntitySnapshot ?? null,
            session.entityMap
          )
        }
      }
    }

    if (zusammenfassung !== undefined) {
      const normalize = (text: string): string => cleanText(text).replace(/\r\n/g, '\n').trim()
      const next = normalize(zusammenfassung)
      if (!next) return { ok: false, reason: 'summary-empty' }
      if (next !== normalize(source.summary ?? '')) {
        const restored = restoreField(redact.trace(row.summary ?? ''), next)
        if (restored === null) return { ok: false, reason: 'placeholder' }
        const { text: summary, spans } = restored
        if (!staysRedacted(redact, summary, spans)) {
          return { ok: false, reason: 'protected', index: null }
        }
        if (summary.length > MAX_SUMMARY_CHARS) return { ok: false, reason: 'summary-too-long' }
        if (summary !== row.summary) {
          input.summary = summary
          input.summaryModelId = null
          input.summaryEntitySnapshot = mergeSnapshot(
            summary,
            row.summary,
            session.summaryEntitySnapshot ?? null,
            session.entityMap
          )
        }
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
