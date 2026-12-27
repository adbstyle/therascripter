import { statSync } from 'fs'
import type Database from 'better-sqlite3'
import { TaskRepository } from '../db/repositories/TaskRepository'
import { SessionService } from './SessionService'
import { ProcessWatchdog } from './ProcessWatchdog'
import type { ExecutorRuntime, TaskExecutor } from './task-executors'
import { createStubExecutors } from './task-executors'
import { sendToRenderer } from '../utils/ipc-helpers'
import { validateIntermediateFile } from '../utils/file-ops'
import type { Task, TaskType, Session, SessionStatus, SessionType } from '../../shared/types'
import { AUDIO_PIPELINE, PDF_PIPELINE } from '../../shared/constants/pipeline'
import { getActiveModelId } from './ModelDownloadService'
import { captureProcessedModels } from './ProvenanceCapture'
import { isToolBlockedMessage } from '../../shared/tool-blocked'
import { stripAbsolutePaths } from '../utils/userFacingError'

// Issue #80 / DR-5: tasks[] is the source of truth for "current step".
// SessionStatus only carries lifecycle phase (queued / processing / review / error / recording).
// The previous TASK_TO_SESSION_STATUS map and getSessionStatusForTask helper were removed.

const RECOVERY_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes

/**
 * Issue #80 / Phases C+H — compute the planned (visible) pipeline steps for
 * a session. Frozen at queued → processing and stored in Session.plannedSteps;
 * the renderer reads this via task:started's totalSteps/stepIndex.
 *
 * Pipeline order is sourced from `src/shared/constants/pipeline.ts`
 * (CLAUDE.md: no local duplicate of the order).
 *
 * Conditional steps:
 *   - summarization: included iff a summarization model is configured AND
 *     installed on disk. The executor itself also gracefully skips at runtime
 *     if the model becomes unavailable, but we omit it from plannedSteps so
 *     the UI doesn't show a step that won't actually do anything.
 *   - ocr (PDF only): always included. The executor self-skips when extraction
 *     reports no scanned pages, so the cost for text-only PDFs is one no-op
 *     task. Previously gated on the import-time pdfHasScannedPages heuristic,
 *     but that heuristic samples only the first 3 pages and could disagree
 *     with extraction-time per-page detection, leaving partially-scanned PDFs
 *     stuck without a transcriptPath when extraction discovered scanned pages
 *     beyond the sample window.
 */
export function computePlannedSteps(session: Session): TaskType[] {
  // getActiveModelId already verifies disk presence and returns null on
  // missing/unknown — so a non-null result implies the model is installed
  // and the executor has a real path to work with.
  const summarizationActive = getActiveModelId('summarization') !== null

  if (session.type === 'audio') {
    return AUDIO_PIPELINE.filter((step) => step !== 'summarization' || summarizationActive)
  }

  return PDF_PIPELINE.filter((step) => step !== 'summarization' || summarizationActive)
}

/** Nur die Fehlerart: die Meldung eines Jobs kann Text enthalten. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error
}

/**
 * Arbeit ausserhalb der Pipelines, die nie neben einem ML-Schritt laufen darf
 * (#265: Pseudonymisierung einer Notiz). Nur im Speicher.
 */
export interface ExclusiveJob {
  key: string
  run(
    signal: AbortSignal,
    onProgress: (progress: number) => void,
    runtime: ExecutorRuntime
  ): Promise<void>
  /** Synchron beim Abbrechen oder Beenden, vor `onSettled`. */
  onCancel?(): void
  /** Die Aufnahme-Pause hat sich geändert, während der Job wartet. */
  onPauseChanged?(paused: boolean): void
  onSettled(result: { status: 'done' | 'failed' | 'cancelled'; error?: unknown }): void
}

export class TaskQueueService {
  private repository: TaskRepository
  private sessionService: SessionService
  private executors: Map<TaskType, TaskExecutor>
  /** Max. Crash-Recoveries pro Task, bevor er als Poison-Task failed (016). */
  private static readonly MAX_BOOT_RECOVERY_ATTEMPTS = 2

  private processing = false
  private shouldStop = false
  /** Verarbeitung wartet darauf — z. B. die Werkzeug-Prüfung beim Start (#168). */
  private startGate: Promise<unknown> = Promise.resolve()
  // Während einer laufenden Aufnahme startet die Queue keine neuen Tasks
  // (kein Lüfterlärm in der Therapiesitzung); ein bereits laufender Task
  // läuft aus. In-memory: App-Neustart startet unpausiert.
  private pausedForRecording = false
  private recoveryTimer: ReturnType<typeof setInterval> | null = null
  // Tracks the AbortController for the currently running task so that
  // abortRunningForSession() (called from SessionService.deleteSession) can
  // signal the executor to stop cleanly. See DR-6 in plans/2026-04-29-pipeline-progress-ui-issue-80.md.
  private runningController: { key: string; controller: AbortController } | null = null
  /** Wartende Jobs; der laufende steht in `runningJob`. */
  private jobs: ExclusiveJob[] = []
  private runningJob: { job: ExclusiveJob; cancelled: boolean } | null = null
  /**
   * Läuft vor jedem Task, bevor er als running gilt (Epic #192): beendet den
   * Suchprozess und bricht die Vektorphase ab — nie gleichzeitig mit NER,
   * whisper oder llama (8-GB-Budget, #209 AK 17).
   */
  private beforeTask: (() => Promise<unknown>) | null = null
  /**
   * Epic #192: ob Tasks warten — im Speicher, höchstens 1 s alt (die
   * Vektorphase fragt vor jedem Batch; keine DB-Abfrage pro Batch). Jeder
   * neue Task setzt ihn sofort auf true.
   */
  private pendingCache: { value: boolean; at: number } | null = null
  private activityListener: (() => void) | null = null

  constructor(private readonly db: Database.Database) {
    this.repository = new TaskRepository(db)
    this.sessionService = new SessionService(db)
    this.executors = createStubExecutors()
  }

  registerExecutor(type: TaskType, executor: TaskExecutor): void {
    this.executors.set(type, executor)
  }

  enqueuePipeline(sessionId: string, sessionType: SessionType): Task[] {
    const session = this.sessionService.getSession(sessionId)
    if (!session) {
      throw new Error(`Session ${sessionId} not found in enqueuePipeline`)
    }

    // Issue #80: filter the pipeline through computePlannedSteps and freeze
    // the result on the session. This is the single source of truth for
    //   - which tasks get enqueued (here)
    //   - the renderer's "Schritt N/M" counter (via task:started)
    //   - retrySession's resume slice
    // Previously enqueuePipeline used the raw AUDIO_PIPELINE / PDF_PIPELINE
    // constants while computePlannedSteps filtered them, causing a brief
    // "Schritt 0/N" flicker for filtered-out tasks (summarization without
    // model installed, ocr on text-only PDFs).
    const plannedSteps = computePlannedSteps(session)
    // Issue #84 Story I — capture-at-source: snapshot the active models per
    // group for this run so the Review-Editor can show provenance later.
    // Done together with plannedSteps so both states are consistent.
    const processedWithModels = captureProcessedModels(plannedSteps)

    // Transaktional: ein Throw mitten im Task-Insert hinterließ vorher eine
    // Partial-Pipeline (z. B. nur diarization+transcription), die bis
    // 'review' durchlief — ohne Anonymisierung.
    const tasks = this.db.transaction(() => {
      this.sessionService.updateSession(sessionId, { plannedSteps, processedWithModels })
      const created: Task[] = []
      for (const type of plannedSteps) {
        created.push(this.repository.create({ sessionId, type }))
        this.pendingCache = { value: true, at: Date.now() }
      }
      return created
    })()

    console.log(
      `[TaskQueue] Enqueued ${plannedSteps.length} tasks for session ${sessionId} (${sessionType}) — ${plannedSteps.join(',')}`
    )

    // Phase D.4 — emit queue positions so waiting cards can render "Wartet — Position N"
    this.broadcastQueuePositions()

    // Kick off processing if not already running
    this.scheduleNext()

    return tasks
  }

  getSessionTasks(sessionId: string): Task[] {
    return this.repository.findBySession(sessionId)
  }

  /**
   * Aborts the running task (if any) for the given session and cancels all
   * pending tasks. Called from SessionService.deleteSession to ensure no
   * zombie executor remains after the session is removed.
   *
   * Idempotent: calling multiple times for the same session is safe.
   * If no task is running for the session, only pending cancellation runs.
   */
  abortRunningForSession(sessionId: string): void {
    if (this.runningController?.key === sessionId) {
      this.runningController.controller.abort()
    }
    const cancelled = this.repository.cancelPendingForSession(sessionId)
    if (cancelled > 0) {
      console.log(
        `[TaskQueue] Cancelled ${cancelled} pending tasks for deleted session ${sessionId}`
      )
    }
    this.broadcastQueuePositions()
  }

  /**
   * Issue #80 / Phase D.4 — broadcasts the current queue positions to all
   * renderers so waiting cards can show "Wartet — Position N". Emitted on
   * every queue mutation (enqueue, completion, abort).
   *
   * Position is 1-based and ordered by createdAt ascending. Sessions in
   * 'recording' or already 'processing' are excluded from the queue map.
   */
  private broadcastQueuePositions(): void {
    const queued = this.sessionService
      .getAllSessions()
      .filter((s) => s.status === 'queued')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const positions: Record<string, number> = {}
    queued.forEach((s, idx) => {
      positions[s.id] = idx + 1
    })
    sendToRenderer('queue:positions', { positions })
  }

  retrySession(sessionId: string): void {
    const session = this.sessionService.getSession(sessionId)
    if (!session) throw new Error(`Session ${sessionId} nicht gefunden`)
    if (session.status !== 'error') {
      throw new Error(`Session ${sessionId} ist nicht im Fehlerstatus`)
    }

    // Issue #80: slice from session.plannedSteps (frozen at first enqueue) so
    // retry honours the same filter the original run used (no OCR re-add for
    // text-only PDFs, no summarization re-add when no model installed).
    // Legacy session rows from before Phase H have null plannedSteps —
    // recompute now and freeze so processNext doesn't drift.
    const pipeline = session.plannedSteps ?? computePlannedSteps(session)
    const resumeIndex = this.findResumeIndex(session, pipeline)

    // Issue #84 Story I — re-capture provenance: the user may have switched
    // the active model between runs; the relevant snapshot is what actually
    // produces the next attempt, not the previous failed one.
    const processedWithModels = captureProcessedModels(pipeline)
    const remainingSteps = pipeline.slice(resumeIndex)

    // Transaktional wie enqueuePipeline: delete + create + Status-Update
    // sind alles-oder-nichts, sonst kann ein Crash mid-retry eine Session
    // in 'error' mit halb neu erzeugten Tasks hinterlassen.
    this.db.transaction(() => {
      // Remove all non-completed task rows (failed + cancelled)
      const deleted = this.repository.deleteNonCompletedForSession(sessionId)
      if (deleted > 0) {
        console.log(`[TaskQueue] Deleted ${deleted} non-completed tasks for session ${sessionId}`)
      }

      // Create pending tasks for remaining pipeline steps
      for (const type of remainingSteps) {
        this.repository.create({ sessionId, type })
        this.pendingCache = { value: true, at: Date.now() }
      }

      // Transition session: error → queued. The first task's start will then push
      // queued → processing automatically (see executeTask). errorMessage is cleared
      // so the renderer doesn't surface stale state from the failed run while the
      // retry is in flight. Issue #80 DR-7: increment retryCount so the UI can
      // surface the 3-stage support hint after repeated failures.
      this.sessionService.updateSession(sessionId, {
        status: 'queued',
        errorMessage: null,
        // Eine Blockade durch macOS zählt nicht zur Grenze von 3 Versuchen (#168 AK 6)
        retryCount: isToolBlockedMessage(session.errorMessage)
          ? (session.retryCount ?? 0)
          : (session.retryCount ?? 0) + 1,
        plannedSteps: pipeline,
        processedWithModels
      })
    })()

    console.log(
      `[TaskQueue] Retrying session ${sessionId} from step ${remainingSteps[0]} ` +
        `(skipping ${resumeIndex} completed step(s))`
    )

    this.scheduleNext()
  }

  /**
   * Warum fehlt die Zusammenfassung? 'tool-blocked', wenn der letzte Versuch
   * an einem von macOS blockierten Werkzeug scheiterte (#168 PC 1), sonst null.
   */
  summaryMissingReason(sessionId: string): 'tool-blocked' | null {
    // Ohne aktives Modell liesse sich nichts nachholen — dann kein Hinweis
    if (getActiveModelId('summarization') === null) return null
    const latest = this.repository
      .findBySession(sessionId)
      .filter((t) => t.type === 'summarization')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    return latest?.status === 'failed' && isToolBlockedMessage(latest.error) ? 'tool-blocked' : null
  }

  /**
   * Zusammenfassung einer fertigen Sitzung nachholen, z. B. nachdem eine
   * Blockade behoben ist (#168 AK 6). false, wenn es nichts zu tun gibt
   * (Sitzung nicht im Review, kein Modell aktiv, Versuch läuft schon).
   */
  regenerateSummary(sessionId: string): boolean {
    const session = this.sessionService.getSession(sessionId)
    if (!session || session.status !== 'review') return false
    if (getActiveModelId('summarization') === null) return false
    const running = this.repository
      .findBySession(sessionId)
      .some((t) => t.type === 'summarization' && (t.status === 'pending' || t.status === 'running'))
    if (running) return false
    this.repository.create({ sessionId, type: 'summarization' })
    this.pendingCache = { value: true, at: Date.now() }
    this.notifyActivity()
    this.scheduleNext()
    return true
  }

  private findResumeIndex(session: Session, pipeline: readonly TaskType[]): number {
    // Maps each task type to the session field that proves it completed successfully.
    // PDF extraction's success is gated on BOTH extractedPath AND transcriptPath:
    // pre-fix sessions could end up with extractedPath set but transcriptPath
    // missing, which used to wedge retries at anonymization. Treating the pair
    // as a single proof restarts those sessions from extraction on retry.
    const extractionOutput =
      session.extractedPath && session.transcriptPath ? session.extractedPath : null
    const outputField: Partial<Record<TaskType, string | null>> = {
      transcription: session.transcriptPath,
      diarization: session.diarizationPath,
      alignment: session.alignedTranscriptPath,
      extraction: extractionOutput,
      anonymization: session.anonymizedPath
    }

    for (let i = 0; i < pipeline.length; i++) {
      const taskType = pipeline[i]

      // OCR has no separate output file — always re-run if reached
      if (taskType === 'ocr') return i

      // Summarization writes to sessions.summary directly (no separate file).
      // It's also the last step in both pipelines, so once everything before
      // succeeded the only remaining work is to (re-)run summarization.
      if (taskType === 'summarization') return i

      const filePath = outputField[taskType]
      if (!filePath) return i

      const result = validateIntermediateFile(filePath)
      if (!result.ok) {
        console.warn(`[TaskQueue] Resume validation failed for ${taskType}: ${result.error}`)
        return i
      }
    }

    // All steps reported valid output — restart from the last step (summarization).
    // In practice the explicit summarization branch above will have already
    // returned; this is the defensive fallback if the pipeline ever changes shape.
    return pipeline.length - 1
  }

  recoverStuckTasks(): number {
    // Boot-Recovery mit Poison-Erkennung: ein Task, der bereits
    // MAX_BOOT_RECOVERY_ATTEMPTS mal nach einem Crash zurückgesetzt wurde
    // und WIEDER als 'running' vorgefunden wird, crasht die App
    // reproduzierbar (z. B. nativer OOM) — erneutes pending würde eine
    // endlose Crash-Schleife erzeugen. Sauberer Shutdown zählt nicht:
    // shutdown() setzt selbst auf pending zurück, ohne attempts zu erhöhen.
    const running = this.repository.findRunning()
    for (const task of running) {
      const attempts = task.attempts + 1
      if (attempts > TaskQueueService.MAX_BOOT_RECOVERY_ATTEMPTS) {
        const message =
          'Dieser Verarbeitungsschritt ist mehrfach unerwartet abgebrochen. ' +
          'Bitte versuchen Sie es mit "Erneut versuchen" — tritt der Fehler erneut auf, ' +
          'starten Sie die App neu oder kontaktieren Sie den Support.'
        this.repository.update(task.id, {
          status: 'failed',
          error: message,
          completedAt: new Date().toISOString(),
          attempts
        })
        this.handleTaskFailure(task, message)
        console.warn(
          `[TaskQueue] Task ${task.type} für Session ${task.sessionId} nach ${attempts} Boot-Recoveries poisoned`
        )
      } else {
        this.repository.update(task.id, {
          status: 'pending',
          startedAt: null,
          progress: 0,
          attempts
        })
      }
    }
    return running.length
  }

  /** Find sessions stuck in a processing state with no pending/running tasks and mark as error */
  recoverOrphanedSessions(): number {
    const processingStatuses: SessionStatus[] = ['queued', 'processing']
    let recovered = 0

    const allSessions = this.sessionService.getAllSessions()

    for (const session of allSessions) {
      if (!processingStatuses.includes(session.status)) continue

      const tasks = this.repository.findBySession(session.id)
      const hasPendingOrRunning = tasks.some(
        (t) => t.status === 'pending' || t.status === 'running'
      )

      if (!hasPendingOrRunning) {
        try {
          this.sessionService.updateSession(session.id, {
            status: 'error',
            errorMessage: 'Verarbeitung wurde unerwartet abgebrochen.'
          })
          console.log(
            `[TaskQueue] Recovered orphaned session ${session.id} (was ${session.status})`
          )
          recovered++
        } catch (err) {
          console.error(`[TaskQueue] Failed to recover orphaned session ${session.id}:`, err)
        }
      }
    }

    return recovered
  }

  /**
   * Hält die Verarbeitung an, bis `gate` erfüllt ist (auch für schon
   * eingereihte Aufgaben). Für die Werkzeug-Prüfung beim Start: sonst
   * scheiterte die erste Aufgabe an einem Werkzeug, das gleich repariert wird.
   */
  holdUntil(gate: Promise<unknown>): void {
    this.startGate = gate.catch(() => undefined)
  }

  start(): void {
    this.shouldStop = false
    this.startPeriodicRecovery()
    this.scheduleNext()
  }

  stop(): void {
    this.shouldStop = true
    this.stopPeriodicRecovery()
  }

  /**
   * Geordneter Shutdown für before-quit: stoppt die Queue, abortet den
   * laufenden Executor (killt damit den ML-Subprozess über runSubprocess)
   * und wartet bounded, bis processNext gesettelt hat — erst danach darf
   * die DB geschlossen werden. Vorher überlebten whisper/python/llama den
   * App-Exit und der Executor schrieb in eine bereits geschlossene DB.
   */
  async shutdown(timeoutMs = 8_000): Promise<void> {
    this.shouldStop = true
    this.stopPeriodicRecovery()
    for (const job of [...this.jobs]) this.cancelJob(job.key)
    if (this.runningJob) this.cancelJob(this.runningJob.job.key)
    this.runningController?.controller.abort()
    const deadline = Date.now() + timeoutMs
    while (this.processing && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  isProcessing(): boolean {
    return this.processing
  }

  /**
   * Hook vor jedem Task (Epic #192). Der Task beginnt erst, wenn das Promise
   * erfüllt ist; ein Fehler darin hält ihn nicht auf.
   */
  setBeforeTaskHook(hook: (() => Promise<unknown>) | null): void {
    this.beforeTask = hook
  }

  /**
   * Läuft eine Verarbeitung oder steht eine an, die nicht auf das Ende einer
   * Aufnahme wartet? Solange das gilt, startet der Suchprozess nicht
   * (#209 AK 18): eine Aufnahme selbst sperrt die Suche nach Bedeutung nicht.
   */
  hasActiveWork(): boolean {
    if (this.processing) return true
    if (this.pausedForRecording) return false
    if (this.jobs.length > 0) return true
    const now = Date.now()
    if (this.pendingCache && now - this.pendingCache.at < 1_000) return this.pendingCache.value
    let value = false
    try {
      value = this.repository.findPending() !== null
    } catch {
      value = false
    }
    this.pendingCache = { value, at: now }
    return value
  }

  /**
   * Epic #192: informiert, sobald sich `hasActiveWork()` ändern kann
   * (Verarbeitung beginnt/endet, Tasks eingereiht, Aufnahme-Pause) — die
   * Oberfläche erfährt so sofort, dass die Suche nach Bedeutung (nicht) geht.
   */
  setActivityListener(listener: (() => void) | null): void {
    this.activityListener = listener
  }

  private notifyActivity(): void {
    try {
      this.activityListener?.()
    } catch (err) {
      console.error('[TaskQueue] Aktivitäts-Beobachter fehlgeschlagen:', err)
    }
  }

  /**
   * Läuft ein Schritt oder wartet einer? Anders als isProcessing() auch true
   * zwischen zwei Pipeline-Schritten und während die Warteschlange für eine
   * Aufnahme pausiert — ein App-Update darf dann nicht neu starten (#164).
   */
  hasWork(): boolean {
    if (this.processing || this.jobs.length > 0) return true
    try {
      return this.repository.findPending() !== null
    } catch {
      return false
    }
  }

  /**
   * Pausiert/resumt die Queue für die Dauer einer Aufnahme. Greift im
   * processNext()-Guard, also zwischen Pipeline-Steps — jeder Step
   * (whisper/pyannote/flair/llama) ist rechenintensiv. Idempotent.
   */
  setRecordingPause(paused: boolean): void {
    if (this.pausedForRecording === paused) return
    this.pausedForRecording = paused
    console.log(`[TaskQueue] Recording pause ${paused ? 'ON' : 'OFF'}`)
    this.notifyActivity()
    for (const job of this.jobs) job.onPauseChanged?.(paused)
    if (!paused) this.scheduleNext()
  }

  isPausedForRecording(): boolean {
    return this.pausedForRecording
  }

  /**
   * Stellt einen Job an; er läuft vor dem nächsten Verarbeitungsschritt, weil
   * der USER darauf wartet. false, wenn einer mit dem Schlüssel schon ansteht
   * oder die Warteschlange beendet wird.
   */
  enqueueJob(job: ExclusiveJob): boolean {
    if (this.shouldStop) return false
    const running = this.runningJob
    if (running && !running.cancelled && running.job.key === job.key) return false
    if (this.jobs.some((queued) => queued.key === job.key)) return false
    this.jobs.push(job)
    this.scheduleNext()
    return true
  }

  /** Wartend: sofort beendet. Laufend: abgebrochen, `onSettled` folgt. */
  cancelJob(key: string): void {
    const index = this.jobs.findIndex((job) => job.key === key)
    if (index >= 0) {
      const [job] = this.jobs.splice(index, 1)
      this.safely(() => job.onCancel?.())
      this.safely(() => job.onSettled({ status: 'cancelled' }))
      this.notifyActivity()
      return
    }
    const running = this.runningJob
    if (running && running.job.key === key && !running.cancelled) {
      running.cancelled = true
      this.safely(() => running.job.onCancel?.())
      this.runningController?.controller.abort()
    }
  }

  private safely(step: () => void): void {
    try {
      step()
    } catch (err) {
      console.error('[TaskQueue] Rückmeldung eines Jobs fehlgeschlagen:', errorName(err))
    }
  }

  /** Fire-and-forget wrapper that swallows rejections during shutdown */
  private scheduleNext(): void {
    this.notifyActivity()
    this.processNext().catch(() => {
      // Swallow errors during shutdown (e.g., DB closed)
    })
  }

  private async processNext(): Promise<void> {
    await this.startGate
    if (this.processing || this.shouldStop || this.pausedForRecording) return

    const job = this.jobs[0]
    if (job) {
      await this.runJob(job)
      return
    }

    let task: Task | null
    try {
      task = this.repository.findPending()
    } catch {
      // DB may be closed during shutdown
      return
    }
    if (!task) {
      if (this.pendingCache?.value) {
        this.pendingCache = { value: false, at: Date.now() }
        this.notifyActivity()
      }
      return
    }

    this.processing = true
    this.notifyActivity()

    if (this.beforeTask) {
      await this.runBeforeTask()
      // Während des Hooks können Beenden, eine Aufnahme oder ein Löschen
      // dazwischengekommen sein — dann den Task (noch) nicht starten.
      let current: Task | null = null
      try {
        current = this.repository.findPending()
      } catch {
        // DB während des Beendens geschlossen
      }
      if (this.shouldStop || this.pausedForRecording || current?.id !== task.id) {
        this.processing = false
        this.pendingCache = null
        this.notifyActivity()
        if (!this.shouldStop && !this.pausedForRecording && (current || this.jobs.length > 0)) {
          setTimeout(() => this.scheduleNext(), 0)
        }
        return
      }
    }

    console.log(`[TaskQueue] Starting task ${task.type} for session ${task.sessionId}`)

    const executor = this.executors.get(task.type)
    if (!executor) {
      const error = `No executor registered for task type: ${task.type}`
      console.error(`[TaskQueue] ${error}`)
      this.repository.update(task.id, {
        status: 'failed',
        error,
        completedAt: new Date().toISOString()
      })
      this.handleTaskFailure(task, error)
      this.processing = false
      this.scheduleNext()
      return
    }

    // Issue #80 DR-5: transition session queued → processing on first task start.
    // While further tasks remain, the status stays 'processing' (self-transition allowed).
    // plannedSteps is normally already frozen by enqueuePipeline; fall back to
    // computePlannedSteps only for legacy migration rows that have null plannedSteps.
    const session = this.sessionService.getSession(task.sessionId)
    if (session && session.status === 'queued') {
      const plannedSteps = session.plannedSteps ?? computePlannedSteps(session)
      try {
        this.sessionService.updateSession(task.sessionId, {
          status: 'processing',
          plannedSteps
        })
      } catch (err) {
        console.error(`[TaskQueue] Failed to transition session to processing:`, err)
      }
    }

    // Mark as running
    this.repository.update(task.id, {
      status: 'running',
      startedAt: new Date().toISOString()
    })

    // Set up watchdog with AbortController
    const controller = new AbortController()
    this.runningController = { key: task.sessionId, controller }
    const audioDurationSec = this.getAudioDurationSec(task)
    const watchdog = new ProcessWatchdog({
      taskType: task.type,
      audioDurationSec,
      onStall: () => controller.abort()
    })

    // Issue #80 / Phase D — emit task:started with stepIndex/totalSteps
    // derived from session.plannedSteps. The renderer uses this to avoid
    // predicting the next task locally (DR-2).
    const sessionForPlan = this.sessionService.getSession(task.sessionId)
    const plannedSteps = sessionForPlan?.plannedSteps ?? []
    const stepIndex = plannedSteps.indexOf(task.type) + 1 // 1-based; 0 if missing
    const totalSteps = plannedSteps.length

    sendToRenderer('task:started', {
      sessionId: task.sessionId,
      taskType: task.type,
      stepIndex,
      totalSteps
    })

    // Issue #80 / Phase E.3 — backend-side throttle to ≤4 Hz so renderer can't
    // be overwhelmed by chatty executors (whisper-cli emits ~20 Hz from stderr).
    // Boundary values 0 and 1 always pass through.
    let lastProgressEmit = 0
    const PROGRESS_THROTTLE_MS = 250

    const onProgress = (progress: number): void => {
      watchdog.heartbeat()
      this.repository.update(task.id, { progress })
      const now = Date.now()
      if (progress === 0 || progress >= 1 || now - lastProgressEmit >= PROGRESS_THROTTLE_MS) {
        lastProgressEmit = now
        sendToRenderer('task:progress', {
          sessionId: task.sessionId,
          taskType: task.type,
          progress
        })
      }
    }

    const runtime = {
      setAudioDurationSec: (sec: number): void => {
        watchdog.setAudioDurationSec(sec)
      },
      setStallThresholdMs: (ms: number): void => {
        watchdog.setStallThresholdMs(ms)
      },
      // Lebenszeichen ohne Fortschritt: kein repository.update, kein
      // task:progress-Event — der Renderer soll nicht bei jedem Herzschlag
      // eines still ladenden Modells neu rendern.
      heartbeat: (): void => {
        watchdog.heartbeat()
      }
    }

    watchdog.start()

    try {
      await executor.execute(task, onProgress, controller.signal, runtime)

      // Mark completed
      this.repository.update(task.id, {
        status: 'completed',
        progress: 1,
        completedAt: new Date().toISOString()
      })

      console.log(`[TaskQueue] Task ${task.type} completed for session ${task.sessionId}`)

      // Update session status based on completed task
      this.handleTaskCompletion(task)

      // Notify renderer
      sendToRenderer('task:completed', {
        sessionId: task.sessionId,
        taskType: task.type
      })
    } catch (error) {
      // Shutdown-Abort ist kein Fehler: Task zurück auf pending, damit der
      // nächste Start ihn nahtlos fortsetzt. failed + session:error würde
      // dem User nach jedem Quit-mit-laufendem-Task einen Retry zeigen.
      if (this.shouldStop && controller.signal.aborted) {
        try {
          this.repository.update(task.id, {
            status: 'pending',
            progress: 0,
            startedAt: null
          })
        } catch (resetErr) {
          console.error('[TaskQueue] Shutdown-Reset des Tasks fehlgeschlagen:', resetErr)
        }
        console.log(
          `[TaskQueue] Task ${task.type} für Session ${task.sessionId} beim Shutdown auf pending zurückgesetzt`
        )
        return
      }

      const errorMessage = controller.signal.aborted
        ? 'Verarbeitung reagiert nicht mehr'
        : error instanceof Error
          ? error.message
          : String(error)
      console.error(
        `[TaskQueue] Task ${task.type} failed for session ${task.sessionId}:`,
        errorMessage
      )

      this.repository.update(task.id, {
        status: 'failed',
        error: errorMessage,
        completedAt: new Date().toISOString()
      })

      this.handleTaskFailure(task, errorMessage)
    } finally {
      watchdog.stop()
      this.runningController = null

      // Issue #202: wurde die Sitzung während des Laufs gelöscht, kann ein
      // Executor, der den Abbruch nicht sofort beachtet, danach noch Dateien
      // geschrieben haben — diese hier mit demselben Code wie beim Löschen
      // erneut entfernen.
      try {
        this.sessionService.removeFilesIfDeleted(task.sessionId)
      } catch (cleanupErr) {
        console.error('[TaskQueue] Nachräumen einer gelöschten Sitzung fehlgeschlagen:', cleanupErr)
      }

      this.processing = false
      this.pendingCache = null
      this.notifyActivity()

      // Phase D.4 — task ended (success or fail), queue positions may have shifted
      this.broadcastQueuePositions()

      // Process next task (use setTimeout to avoid stack overflow on long chains)
      if (!this.shouldStop) {
        setTimeout(() => this.scheduleNext(), 0)
      }
    }
  }

  private async runBeforeTask(): Promise<void> {
    try {
      await this.beforeTask?.()
    } catch (err) {
      console.error('[TaskQueue] Hook vor dem Task fehlgeschlagen:', err)
    }
  }

  /** Wie ein Task, ohne Sitzung, Status und Events. Fehlertexte nie ins Log. */
  private async runJob(job: ExclusiveJob): Promise<void> {
    this.processing = true
    this.notifyActivity()
    if (this.beforeTask) await this.runBeforeTask()
    if (this.shouldStop || this.pausedForRecording || this.jobs[0] !== job) {
      this.processing = false
      this.notifyActivity()
      if (!this.shouldStop && !this.pausedForRecording) setTimeout(() => this.scheduleNext(), 0)
      return
    }
    this.jobs.shift()
    const state = { job, cancelled: false }
    this.runningJob = state
    const controller = new AbortController()
    this.runningController = { key: `job:${job.key}`, controller }
    const watchdog = new ProcessWatchdog({
      taskType: 'anonymization',
      onStall: () => controller.abort()
    })
    watchdog.start()
    let result: Parameters<ExclusiveJob['onSettled']>[0]
    try {
      await job.run(controller.signal, () => watchdog.heartbeat(), {
        setAudioDurationSec: (sec) => watchdog.setAudioDurationSec(sec),
        setStallThresholdMs: (ms) => watchdog.setStallThresholdMs(ms),
        heartbeat: () => watchdog.heartbeat()
      })
      result = { status: state.cancelled ? 'cancelled' : 'done' }
    } catch (error) {
      result = state.cancelled ? { status: 'cancelled' } : { status: 'failed', error }
      if (!state.cancelled) console.error(`[TaskQueue] Job fehlgeschlagen: ${errorName(error)}`)
    } finally {
      watchdog.stop()
    }
    this.runningController = null
    this.runningJob = null
    this.processing = false
    this.pendingCache = null
    this.safely(() => job.onSettled(result))
    this.notifyActivity()
    if (!this.shouldStop) setTimeout(() => this.scheduleNext(), 0)
  }

  private getAudioDurationSec(task: Task): number | undefined {
    // Both transcription and diarization use audioDuration-based dynamic stall
    // thresholds (whisper: duration/40 for 5%-progress gap, pyannote: duration/15
    // from Spike A datapoint).
    if (task.type !== 'transcription' && task.type !== 'diarization') return undefined
    try {
      const session = this.sessionService.getSession(task.sessionId)
      if (!session?.audioPath) return undefined
      const stats = statSync(session.audioPath)
      const WAV_HEADER_SIZE = 44
      return Math.max(0, stats.size - WAV_HEADER_SIZE) / (48000 * 2) // 48kHz 16-bit mono
    } catch {
      return undefined
    }
  }

  private handleTaskCompletion(task: Task): void {
    const session = this.sessionService.getSession(task.sessionId)

    // Review-Ungating: die Session erreicht 'review', sobald die
    // Anonymisierung abgeschlossen ist — der Editor lädt nur das
    // anonymisierte Dokument. Die optionale Summarization läuft danach im
    // Hintergrund weiter; ihr task:completed-Event triggert den
    // Renderer-Refetch, der die fertige Summary nachlädt. Der User spart
    // die volle llama-Inferenzzeit (30–120 s) bis zum Editor.
    // retryCount-Reset (DR-7) passiert hier — review ist erreicht.
    if (task.type === 'anonymization' && session?.status === 'processing') {
      try {
        this.sessionService.updateSession(task.sessionId, {
          status: 'review',
          retryCount: 0
        })
      } catch (err) {
        console.error(`[TaskQueue] Failed to transition session ${task.sessionId} to review:`, err)
      }
      return
    }

    const remainingTasks = this.repository.findBySession(task.sessionId)
    const pendingOrRunning = remainingTasks.filter(
      (t) => t.status === 'pending' || t.status === 'running'
    )

    // Fallback für Pipelines ohne Anonymisierungs-Step (defensiv — aktuell
    // enthalten beide Pipelines anonymization). Guard auf 'processing'
    // verhindert die ungültige review→review-Transition, wenn die
    // Hintergrund-Summarization nach dem Ungating abschließt.
    if (pendingOrRunning.length === 0 && session?.status === 'processing') {
      try {
        this.sessionService.updateSession(task.sessionId, {
          status: 'review',
          retryCount: 0
        })
      } catch (err) {
        console.error(`[TaskQueue] Failed to transition session ${task.sessionId} to review:`, err)
      }
    }
    // While tasks remain pending, the session stays in 'processing'.
    // The actual current step is conveyed via task:started IPC events (Phase D).
  }

  private handleTaskFailure(task: Task, errorMessage: string): void {
    // Summarization-Invariante (CLAUDE.md): Fehler dieses Steps dürfen NIE
    // die Session erroren — die Session ist beim Ungating bereits in
    // 'review', ein review→error würde das fertig anonymisierte Transkript
    // hinter einem Retry-Button verstecken. Summary bleibt einfach NULL.
    // (Der Executor failt ohnehin soft; hierher gelangt nur der
    // Watchdog-/Poison-Pfad.)
    if (task.type === 'summarization') {
      console.warn(
        `[TaskQueue] Summarization für Session ${task.sessionId} fehlgeschlagen (${errorMessage}) — Session bleibt in review, Summary bleibt leer`
      )
      // Der Review-Editor zeigt dann ggf. den Hinweis «Werkzeug blockiert» (#168)
      sendToRenderer('summary:changed', { sessionId: task.sessionId })
      return
    }

    // Cancel remaining pending tasks for this session
    const cancelled = this.repository.cancelPendingForSession(task.sessionId)
    if (cancelled > 0) {
      console.log(`[TaskQueue] Cancelled ${cancelled} pending tasks for session ${task.sessionId}`)
    }

    // Sichtbar ohne absolute Pfade (Benutzername, Installationsort); die
    // vollständige Meldung steht im Log und in der Task-Zeile
    const visibleMessage = stripAbsolutePaths(errorMessage) || 'Verarbeitung fehlgeschlagen.'

    // Set session to error state
    try {
      this.sessionService.updateSession(task.sessionId, {
        status: 'error',
        errorMessage: visibleMessage
      })
    } catch (err) {
      console.error(`[TaskQueue] Failed to set session ${task.sessionId} to error state:`, err)
    }

    // Notify renderer
    sendToRenderer('task:error', {
      sessionId: task.sessionId,
      taskType: task.type,
      error: visibleMessage
    })
  }

  private startPeriodicRecovery(): void {
    this.stopPeriodicRecovery()
    this.recoveryTimer = setInterval(() => {
      if (this.processing || this.shouldStop) return
      try {
        const stuck = this.recoverStuckTasks()
        const orphaned = this.recoverOrphanedSessions()
        if (stuck > 0 || orphaned > 0) {
          console.log(
            `[TaskQueue] Periodic recovery: ${stuck} stuck tasks, ${orphaned} orphaned sessions`
          )
          this.scheduleNext()
        }
      } catch (err) {
        console.error('[TaskQueue] Periodic recovery failed:', err)
      }
    }, RECOVERY_INTERVAL_MS)
  }

  private stopPeriodicRecovery(): void {
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer)
      this.recoveryTimer = null
    }
  }
}

// Singleton
let taskQueueService: TaskQueueService | null = null

export function initTaskQueue(db: Database.Database): TaskQueueService {
  if (taskQueueService) return taskQueueService
  taskQueueService = new TaskQueueService(db)
  return taskQueueService
}

export function getTaskQueue(): TaskQueueService {
  if (!taskQueueService) {
    throw new Error('TaskQueueService not initialized. Call initTaskQueue() first.')
  }
  return taskQueueService
}
