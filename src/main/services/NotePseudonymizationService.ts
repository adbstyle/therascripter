import { randomUUID } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type Database from 'better-sqlite3'
import { BlocklistRepository } from '../db/repositories/BlocklistRepository'
import { NoteRepository, storedContent } from '../db/repositories/NoteRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import { getDataDir } from '../db/connection'
import { notifyExportOutdated, notifyNotesChanged, onNotesDeleted } from './ChangeEvents'
import type { ExclusiveJob, TaskQueueService } from './TaskQueueService'
import type { ExecutorRuntime } from './task-executors'
import { detectEntities } from '../ml/detectEntities'
import { captureProcessedModels } from './ProvenanceCapture'
import { mergeIntoNote } from '../ml/note-pseudonymizer'
import { INVISIBLE_CHARS } from '../ai/aiRedaction'
import { removeFile } from '../utils/file-ops'
import { flushRendererEdits, sendToRenderer } from '../utils/ipc-helpers'
import { isToolBlockedMessage } from '../../shared/tool-blocked'
import { textToNoteDoc } from '../../shared/utils/noteDocument'
import type { MergedEntity } from '../../shared/types/NerTypes'
import type { ProcessedModelsSnapshot, TranscriptData, TranscriptSegment } from '../../shared/types'
import type { NotePseudonymizeStartResult, NotePseudonymizeState } from '../../shared/types/Note'

/**
 * Pseudonymisierung einer Notiz, vom USER angestossen (#265). Läuft als Job der
 * Warteschlange, nie neben einem anderen ML-Schritt. Die Notiz bleibt dabei
 * bearbeitbar. Kein Text der Notiz gehört in ein Log oder eine Meldung.
 */

export interface NotePseudonymizationDeps {
  queue: Pick<TaskQueueService, 'enqueueJob' | 'cancelJob' | 'isPausedForRecording'>
  detect?: typeof detectEntities
  /** Modelle eines Laufs, wie bei Sitzungen festgehalten. */
  capture?: typeof captureProcessedModels
  flush?: () => Promise<unknown>
  dataDir?: () => string
  send?: (state: NotePseudonymizeState) => void
}

/** Anteil der Erkennung am gemeldeten Fortschritt; `detectEntities` endet bei 0.7. */
const DETECTION_END = 0.7
const PROGRESS_INTERVAL_MS = 250

interface Run {
  noteId: string
  /** Die Datei mit dem Text für den Python-Prozess, solange es sie gibt. */
  file: string | null
  count: number
  added: number
  textChanged: boolean
  /** Beim Start der Erkennung festgehalten. */
  models: ProcessedModelsSnapshot | null
  gone: boolean
}

/** Unsichtbar: sie zerteilten einen Namen für NER, Regex und Sperrliste. */
const REMOVED = new RegExp(`[${INVISIBLE_CHARS}\\uFE0F]`)

interface DetectionLine {
  text: string
  /** Pro Zeichen (UTF-16) von `text` die Stelle in der Zeile. */
  positions: number[]
}

/**
 * Die Zeile für die Erkennung: ohne unsichtbare Zeichen, Zeilentrenner als
 * Leerschlag. Zeichen ausserhalb der BMP zählt Python als eines, JavaScript als
 * zwei: ohne Ersatz lägen die gefundenen Stellen daneben.
 */
function detectionLine(line: string): DetectionLine {
  const positions: number[] = []
  let text = ''
  for (let i = 0; i < line.length; i++) {
    if (REMOVED.test(line[i])) continue
    positions.push(i)
    text += line[i]
  }
  text = text.replace(/[\u{10000}-\u{10FFFF}]/gu, '  ').replace(/[\u2028\u2029]/g, ' ')
  return { text, positions }
}

/** Stellen aus den Erkennungszeilen zurück auf die Zeilen der Notiz. */
function toNoteOffsets(entities: MergedEntity[], lines: DetectionLine[]): MergedEntity[] {
  return entities.map((entity) => {
    const { positions } = lines[entity.segmentIndex]
    return {
      ...entity,
      charStart: positions[entity.charStart],
      charEnd: positions[entity.charEnd - 1] + 1
    }
  })
}

/** Funde aus dem gelesenen Stand auf Zeilen mit gleichem Klartext übertragen. */
function followLines(entities: MergedEntity[], before: string[], after: string[]): MergedEntity[] {
  const targets = new Map<string, number[]>()
  after.forEach((line, i) => targets.set(line, [...(targets.get(line) ?? []), i]))
  const moved = new Map<number, number>()
  before.forEach((line, i) => {
    const target = targets.get(line)?.shift()
    if (target !== undefined) moved.set(i, target)
  })
  return entities.flatMap((entity) => {
    const line = moved.get(entity.segmentIndex)
    return line === undefined ? [] : [{ ...entity, segmentIndex: line }]
  })
}

export class NotePseudonymizationService {
  private notes: NoteRepository
  private states = new Map<string, NotePseudonymizeState>()
  /** Der gültige Lauf je Notiz; ein abgebrochener meldet nichts mehr. */
  private runs = new Map<string, Run>()
  private detect: typeof detectEntities
  private capture: typeof captureProcessedModels
  private flush: () => Promise<unknown>
  private dataDir: () => string
  private send: (state: NotePseudonymizeState) => void
  private unsubscribe: () => void

  constructor(
    private db: Database.Database,
    private deps: NotePseudonymizationDeps
  ) {
    this.notes = new NoteRepository(db)
    this.detect = deps.detect ?? detectEntities
    this.capture = deps.capture ?? captureProcessedModels
    this.flush = deps.flush ?? flushRendererEdits
    this.dataDir = deps.dataDir ?? getDataDir
    this.send = deps.send ?? ((state) => sendToRenderer('note:pseudonymizeState', state))
    // Gelöscht, auch mit einem Patientendossier: der Lauf endet
    this.unsubscribe = onNotesDeleted((ids) => {
      for (const id of ids) {
        this.cancel(id)
        this.states.delete(id)
      }
    })
  }

  dispose(): void {
    this.unsubscribe()
  }

  state(noteId: string): NotePseudonymizeState {
    return this.states.get(noteId) ?? { noteId, state: 'idle', progress: 0 }
  }

  start(noteId: string): NotePseudonymizeStartResult {
    const note = this.notes.find(noteId)
    if (!note) return { ok: false, reason: 'not-found' }
    if (this.runs.has(noteId)) return { ok: true }
    this.publish(this.waiting(noteId))
    const run: Run = {
      noteId,
      file: null,
      count: 0,
      added: 0,
      textChanged: false,
      models: null,
      gone: false
    }
    this.runs.set(noteId, run)
    // Abgelehnt wird nur beim Beenden
    if (!this.deps.queue.enqueueJob(this.job(run))) this.finish(run, idle(noteId))
    return { ok: true }
  }

  cancel(noteId: string): void {
    const run = this.runs.get(noteId)
    if (!run) return
    // Sofort: ein neuer Lauf darf gleich starten
    this.finish(run, idle(noteId))
    this.deps.queue.cancelJob(jobKey(noteId))
  }

  private finish(run: Run, state: NotePseudonymizeState): void {
    if (this.runs.get(run.noteId) !== run) return
    this.runs.delete(run.noteId)
    this.publish(state)
  }

  private waiting(noteId: string): NotePseudonymizeState {
    return {
      noteId,
      state: 'waiting',
      progress: 0,
      waitingFor: this.deps.queue.isPausedForRecording() ? 'recording' : 'processing'
    }
  }

  private publish(state: NotePseudonymizeState): void {
    if (state.state === 'idle') this.states.delete(state.noteId)
    else this.states.set(state.noteId, state)
    this.send(state)
  }

  private removeInput(run: Run): void {
    if (run.file) removeFile(run.file)
    run.file = null
  }

  private job(run: Run): ExclusiveJob {
    const { noteId } = run
    return {
      key: jobKey(noteId),
      run: (signal, onProgress, runtime) => this.run(run, signal, onProgress, runtime),
      // Sofort, nicht erst wenn der Prozess beendet ist
      onCancel: () => this.removeInput(run),
      onPauseChanged: () => this.publish(this.waiting(noteId)),
      onSettled: ({ status, error }) => {
        if (status === 'cancelled' || run.gone) {
          this.finish(run, idle(noteId))
        } else if (status === 'failed') {
          const blocked = isToolBlockedMessage(error instanceof Error ? error.message : null)
          this.finish(run, {
            noteId,
            state: 'failed',
            progress: 0,
            reason: blocked ? 'tool-blocked' : 'failed'
          })
        } else {
          const { count, added, textChanged } = run
          this.finish(run, { noteId, state: 'done', progress: 1, count, added, textChanged })
        }
      }
    }
  }

  private async run(
    run: Run,
    signal: AbortSignal,
    onProgress: (progress: number) => void,
    runtime: ExecutorRuntime
  ): Promise<void> {
    const { noteId } = run
    this.publish({ noteId, state: 'running', progress: 0 })
    await this.flush()
    signal.throwIfAborted()
    const read = this.notes.find(noteId)
    if (!read) {
      run.gone = true
      return
    }
    // Leer: nichts zu erkennen, der Python-Prozess startet nicht (und kein Modell)
    run.models = this.capture(read.text.trim() ? ['anonymization'] : [])
    if (!read.text.trim()) {
      this.apply(run, read.text.split('\n'), [])
      return
    }
    const lines = read.text.split('\n')
    const detection = lines.map(detectionLine)
    const segments: TranscriptSegment[] = detection.map(({ text }) => ({
      text,
      start: 0,
      end: 0
    }))

    let lastSent = 0
    const entities = await this.withInputFile(run, segments, (transcriptPath) =>
      this.detect({
        transcriptPath,
        segments,
        // Nichts Erkanntes still verwerfen: der Lauf gibt die Notiz frei
        partialWords: 'expand',
        loadBlocklist: () => new BlocklistRepository(this.db).findAll(),
        signal,
        onHeartbeat: () => runtime.heartbeat(),
        onProgress: (progress) => {
          onProgress(progress)
          const now = Date.now()
          if (signal.aborted || now - lastSent < PROGRESS_INTERVAL_MS) return
          lastSent = now
          this.publish({
            noteId,
            state: 'running',
            progress: Math.min(1, progress / DETECTION_END)
          })
        }
      })
    )
    signal.throwIfAborted()
    await this.flush()
    signal.throwIfAborted()
    // Ab hier kein await: nichts kommt zwischen Lesen und Speichern
    this.apply(run, lines, toNoteOffsets(entities, detection))
  }

  private async withInputFile<T>(
    run: Run,
    segments: TranscriptSegment[],
    use: (path: string) => Promise<T>
  ): Promise<T> {
    // Name wie eine Sitzungsdatei: nach einem Absturz entfernt ihn der Start
    const dir = join(this.dataDir(), 'transcripts')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, `${randomUUID()}.json`)
    const transcript: Pick<TranscriptData, 'segments'> = { segments }
    run.file = path
    try {
      writeFileSync(path, JSON.stringify(transcript), { mode: 0o600 })
      return await use(path)
    } finally {
      this.removeInput(run)
    }
  }

  private apply(run: Run, lines: string[], entities: MergedEntity[]): void {
    const current = this.notes.find(run.noteId)
    if (!current) {
      run.gone = true
      return
    }
    const unchanged = current.text === lines.join('\n')
    const stored = storedContent(current)
    const merged = mergeIntoNote(
      stored.document ?? textToNoteDoc(current.text),
      stored.entityMap ?? {},
      unchanged ? entities : followLines(entities, lines, current.text.split('\n'))
    )
    this.db.transaction(() => {
      this.notes.updateContent(
        run.noteId,
        { document: merged.document, entityMap: merged.entityMap },
        unchanged ? 'checked' : 'keep'
      )
      this.notes.setProcessed(run.noteId, run.models!)
    })()
    run.added = merged.added
    run.count = merged.document.content.reduce(
      (sum, p) => sum + p.content.filter((node) => node.type === 'placeholderChip').length,
      0
    )
    run.textChanged = !unchanged
    checkpointAfterDelete(this.db, 'NotePseudonymizationService')
    notifyExportOutdated('noteIds', [run.noteId])
    notifyNotesChanged()
  }
}

function idle(noteId: string): NotePseudonymizeState {
  return { noteId, state: 'idle', progress: 0 }
}

function jobKey(noteId: string): string {
  return `note:${noteId}`
}

let service: NotePseudonymizationService | null = null

export function initNotePseudonymizationService(
  db: Database.Database,
  deps: NotePseudonymizationDeps
): NotePseudonymizationService {
  service ??= new NotePseudonymizationService(db, deps)
  return service
}

export function getNotePseudonymizationService(): NotePseudonymizationService {
  if (!service) throw new Error('NotePseudonymizationService nicht initialisiert')
  return service
}
