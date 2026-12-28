import { existsSync } from 'fs'
import { totalmem } from 'os'
import { LITERATURE_MAX_ATTEMPTS } from '../../shared/literature-config'
import { ToolBlockedError } from '../../shared/tool-blocked'
import type {
  LiteratureBuildError,
  LiteratureFormat,
  LiteraturePartMethod,
  LiteratureProcessing,
  LiteratureProgress
} from '../../shared/types/Literature'
import { cleanLiteratureText } from '../../shared/utils/literatureText'
import type {
  LiteraturePart,
  LiteraturePartResult,
  LiteratureRepository,
  LiteratureWork
} from '../db/repositories/LiteratureRepository'
import { literatureFilePath } from './literatureFiles'
import {
  LiteratureFileError,
  type LiteratureReader,
  type OpenLiteratureFile,
  type PartContent,
  type PartRecognizer
} from './readers/types'

/** Retry while work is waiting; also how long an unused file stays open. */
const IDLE_MS = 30_000
/** Pause after a recognised page. */
const OCR_PAUSE_MS = 50
/** Up to this memory, recognition and vectorising do not run side by side. */
const LOW_MEMORY_BYTES = 8 * 1024 ** 3

export interface LiteratureProcessorDeps {
  repository: Pick<
    LiteratureRepository,
    | 'nextWork'
    | 'hasParts'
    | 'waitsForRecognition'
    | 'claimOpen'
    | 'deferToc'
    | 'releaseOpen'
    | 'startBuild'
    | 'setToc'
    | 'nextWithoutToc'
    | 'claimToc'
    | 'releaseToc'
    | 'fillToc'
    | 'claimNextPart'
    | 'releasePart'
    | 'finishPart'
    | 'progress'
    | 'publish'
    | 'failBuild'
  >
  literatureDir: string
  getReader(format: LiteratureFormat): LiteratureReader | null
  /** null: pages without a text layer stay without text. */
  recognizer: PartRecognizer | null
  isRecording(): boolean
  hasActiveWork(): boolean
  isVectorPhaseRunning(): boolean
  /** Tool check at start; no step begins before. */
  ready: Promise<unknown>
  onProgress(progress: LiteratureProgress): void
  /** The state of a work changed. */
  onChanged(): void
  /** A new text was published. */
  onTextChanged(workId: string): void
  totalMemBytes?: number
}

/** `idle`: nothing to do, or nothing may start now. */
type StepOutcome = 'again' | 'after-ocr' | 'idle'

function errorCode(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: string; name?: string }
  return code ?? name ?? 'unknown'
}

function pause(outcome: StepOutcome): Promise<void> {
  return new Promise((resolve) => {
    if (outcome === 'after-ocr') setTimeout(resolve, OCR_PAUSE_MS)
    else setImmediate(resolve)
  })
}

/**
 * Builds the text of the works, one part at a time, in its own lane beside the
 * task queue (Epic #193). It never counts as work: it gives way to recordings
 * and to every session task, and neither the queue nor the WorkGuard sees it.
 * Every finished part is committed, so nothing is repeated after a restart.
 * Logs name the work id, the part and an error code only.
 */
export class LiteratureProcessor {
  private started = false
  private stopped = false
  private woken = false
  private loop: Promise<void> | null = null
  private step: Promise<StepOutcome> | null = null
  private abort: { workId: string; controller: AbortController } | null = null
  private cached: { workId: string; file: OpenLiteratureFile } | null = null
  private active: { workId: string; phase: LiteraturePartMethod } | null = null
  private recognizerUsable: boolean
  private toolBlocked = false
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private deps: LiteratureProcessorDeps) {
    this.recognizerUsable = deps.recognizer !== null
  }

  start(): void {
    this.started = true
    this.stopped = false
    this.wake()
  }

  /** New work, queue idle, recording ended, vector phase ended, tool state changed. */
  wake(): void {
    if (!this.started || this.stopped) return
    this.woken = true
    this.toolBlocked = false
    this.loop ??= this.run()
  }

  /** Resolves when the running step is finished; starts nothing. */
  async waitForStep(): Promise<void> {
    await this.step
  }

  /** Ends the step on this work and lets go of its file (deletion, restart). */
  abortWork(workId: string): void {
    if (this.abort?.workId === workId) this.abort.controller.abort()
    if (this.cached?.workId === workId) this.closeFile()
  }

  /** Aborts the running step and resolves once it has ended. */
  async stop(): Promise<void> {
    this.stopped = true
    this.abort?.controller.abort()
    this.clearIdleTimer()
    await this.loop
    this.closeFile()
  }

  stateOf(
    work: Pick<LiteratureWork, 'id' | 'buildGen' | 'buildMode' | 'buildError'>
  ): LiteratureProcessing {
    const { id, buildGen } = work
    if (buildGen === null) {
      return work.buildError ? { state: 'failed', reason: work.buildError } : { state: 'ready' }
    }
    const counts = this.deps.repository.progress(id, buildGen)
    if (this.active?.workId === id) {
      return { state: 'running', phase: this.active.phase, ...counts }
    }
    const needsRecognizer =
      counts.total === 0
        ? work.buildMode === 'ocr'
        : this.deps.repository.waitsForRecognition(id, buildGen)
    const waitingFor =
      this.blocker() ??
      (needsRecognizer && (!this.recognizerUsable || this.toolBlocked) ? 'tool' : 'queue')
    return { state: 'waiting', waitingFor, ...counts }
  }

  private blocker(): 'recording' | 'processing' | null {
    if (this.deps.isRecording()) return 'recording'
    return this.deps.hasActiveWork() ? 'processing' : null
  }

  private async run(): Promise<void> {
    try {
      await this.deps.ready.catch(() => {})
      while (!this.stopped) {
        this.woken = false
        this.step = this.runStep()
        const outcome = await this.step
        this.step = null
        if (outcome === 'idle' && !this.woken) break
        await pause(outcome)
      }
    } finally {
      this.loop = null
      this.setActive(null)
      this.armIdleTimer()
    }
  }

  private async runStep(): Promise<StepOutcome> {
    try {
      return await this.advance()
    } catch (error) {
      console.warn(`[Literature] Step failed (${this.abort?.workId}, ${errorCode(error)})`)
      return 'idle'
    } finally {
      this.abort = null
    }
  }

  private async advance(): Promise<StepOutcome> {
    if (this.blocker()) return 'idle'
    const { recognizer, repository } = this.deps
    this.recognizerUsable = recognizer !== null && (await recognizer.available().catch(() => false))
    // Checked again: a recording or a session may have arrived meanwhile.
    if (this.stopped || this.blocker()) return 'idle'
    const ocrAllowed = this.recognizerUsable && !this.toolBlocked && !this.isMemoryBusy()
    const work = repository.nextWork(ocrAllowed)
    if (!work || work.buildGen === null) {
      if (!repository.nextWork(true)) this.closeFile()
      const bare = repository.nextWithoutToc()
      return bare ? this.addToc(bare) : 'idle'
    }

    const controller = new AbortController()
    this.abort = { workId: work.id, controller }
    this.clearIdleTimer()
    if (this.cached && this.cached.workId !== work.id) this.closeFile()

    const gen = work.buildGen
    const { done, total } = repository.progress(work.id, gen)
    if (total > 0 && done === total) return this.publishIfComplete(work, gen)

    const path = literatureFilePath(work, this.deps.literatureDir)
    if (!existsSync(path)) return this.fail(work.id, gen, 'file-missing')
    // With a page count from the published text, recognition needs no reader.
    if (total === 0 && work.buildMode === 'ocr' && work.partCount > 0) {
      repository.startBuild(work.id, gen, work.partCount, 'ocr', work.textGen)
      this.deps.onChanged()
      return 'again'
    }
    const needsFile = total === 0 || !repository.waitsForRecognition(work.id, gen)
    // A new build starts from a freshly opened file, also for the same work.
    if (needsFile && (total === 0 || !this.cached)) {
      this.closeFile()
      return this.openFile(work, gen, path, controller.signal)
    }

    const methods: LiteraturePartMethod[] = ocrAllowed ? ['text', 'ocr'] : ['text']
    const part = repository.claimNextPart(work.id, gen, methods)
    // null also when the last pending parts had used up their attempts.
    if (!part) return this.publishIfComplete(work, gen)
    return this.runPart(work, part, path, controller.signal)
  }

  /**
   * Opens the file; in the first step of a build also creates its parts and
   * table of contents. The attempt is counted before, so that a file that takes
   * the app down is given up.
   */
  private async openFile(
    work: LiteratureWork,
    gen: number,
    path: string,
    signal: AbortSignal
  ): Promise<StepOutcome> {
    const { repository } = this.deps
    const reader = this.deps.getReader(work.format)
    if (!reader) return this.fail(work.id, gen, 'damaged')
    const attempt = repository.claimOpen(work.id, gen)
    if (!attempt) {
      this.deps.onChanged()
      return 'again'
    }

    let file: OpenLiteratureFile | null = null
    try {
      file = await reader.open(path, signal)
      signal.throwIfAborted()
      const isNew = !repository.hasParts(work.id, gen)
      if (isNew && file.partCount === 0) {
        file.close()
        return this.fail(work.id, gen, 'damaged')
      }
      // As long as no part is finished, and before a new build gets its parts:
      // recognition opens the file only once, a quit must not lose it.
      if (repository.progress(work.id, gen).done === 0) {
        // Bookmarks that hung or took down the app must not cost the text
        if (work.format === 'pdf' && attempt > 1) repository.deferToc(work.id)
        else await this.readToc(work.id, gen, file, signal)
      }
      if (isNew) {
        const method = work.buildMode === 'ocr' ? 'ocr' : 'text'
        repository.startBuild(work.id, gen, file.partCount, method)
        this.deps.onChanged()
      }
      repository.releaseOpen(work.id, gen)
    } catch (error) {
      file?.close()
      if (signal.aborted) {
        repository.releaseOpen(work.id, gen)
        return 'again'
      }
      console.warn(`[Literature] File not opened (${work.id}, ${errorCode(error)})`)
      if (error instanceof LiteratureFileError) {
        const code = error.code === 'not-found' ? 'file-missing' : 'damaged'
        return this.fail(work.id, gen, code)
      }
      // The attempt stays counted.
      return 'again'
    }

    // No file is held while pages are recognised: it is in memory as a whole.
    // With text parts left it has to stay, or the next step would open it again.
    if (repository.waitsForRecognition(work.id, gen)) file.close()
    else this.cached = { workId: work.id, file }
    return 'again'
  }

  private async readToc(
    workId: string,
    gen: number,
    file: OpenLiteratureFile,
    signal: AbortSignal
  ): Promise<void> {
    try {
      const toc = await file.readToc(signal)
      signal.throwIfAborted()
      this.deps.repository.setToc(workId, gen, toc)
    } catch (error) {
      if (signal.aborted) throw error
      console.warn(`[Literature] No table of contents (${workId}, ${errorCode(error)})`)
    }
  }

  /**
   * Reads the bookmarks of a PDF that was built without them (#303). Text,
   * index and state of the work stay as they are.
   */
  private async addToc({ id, format, fileName, textGen }: LiteratureWork): Promise<StepOutcome> {
    const { repository } = this.deps
    this.closeFile()
    if (!repository.claimToc(id)) return 'idle'
    const controller = new AbortController()
    this.abort = { workId: id, controller }
    this.clearIdleTimer()
    const { signal } = controller

    let file: OpenLiteratureFile | null = null
    try {
      const reader = this.deps.getReader(format)
      if (!reader) throw new LiteratureFileError('damaged')
      const path = literatureFilePath({ id, fileName }, this.deps.literatureDir)
      file = await reader.open(path, signal)
      const toc = await file.readToc(signal)
      signal.throwIfAborted()
      if (!repository.fillToc(id, textGen, toc)) repository.releaseToc(id)
      else if (toc.length > 0) this.deps.onChanged()
    } catch (error) {
      if (signal.aborted) {
        repository.releaseToc(id)
      } else {
        console.warn(`[Literature] No table of contents (${id}, ${errorCode(error)})`)
        repository.fillToc(id, textGen, [])
      }
    } finally {
      file?.close()
    }
    return 'again'
  }

  private async runPart(
    work: LiteratureWork,
    part: LiteraturePart,
    path: string,
    signal: AbortSignal
  ): Promise<StepOutcome> {
    const { repository, recognizer } = this.deps
    const gen = part.gen
    this.setActive({ workId: work.id, phase: part.method })
    this.reportProgress(work.id, gen, part.method)
    try {
      let result: LiteraturePartResult
      if (part.method === 'ocr') {
        this.closeFile()
        result = recognisedResult(part, await recognizer!.recognize(path, part.ord, signal))
      } else {
        const content = await this.cached!.file.readPart(part.ord, signal)
        result = this.textResult(content)
      }
      signal.throwIfAborted()
      repository.finishPart(part, result)
    } catch (error) {
      if (signal.aborted) {
        repository.releasePart(part)
        return 'again'
      }
      if (error instanceof ToolBlockedError) {
        repository.releasePart(part)
        if (!error.repaired) this.toolBlocked = true
        return 'again'
      }
      console.warn(`[Literature] Part failed (${work.id}, ${part.ord}, ${errorCode(error)})`)
      if (part.attempts >= LITERATURE_MAX_ATTEMPTS) {
        repository.finishPart(part, { state: 'failed', text: part.text })
      }
    }
    this.reportProgress(work.id, gen, part.method)
    this.publishIfComplete(work, gen)
    return part.method === 'ocr' ? 'after-ocr' : 'again'
  }

  private textResult(content: PartContent): LiteraturePartResult {
    switch (content.kind) {
      case 'text': {
        const text = cleanLiteratureText(content.text)
        return { state: text === '' ? 'blank' : 'done', text }
      }
      case 'scan': {
        const text = cleanLiteratureText(content.text)
        return this.deps.recognizer
          ? { state: 'pending', method: 'ocr', text }
          : { state: 'empty', text }
      }
      case 'image':
        return { state: 'empty', text: '' }
      case 'blank':
        return { state: 'blank', text: '' }
      default: {
        const unknown: never = content
        throw new Error(`Unknown content: ${String(unknown)}`)
      }
    }
  }

  private publishIfComplete(work: LiteratureWork, gen: number): StepOutcome {
    const { done, total } = this.deps.repository.progress(work.id, gen)
    if (total === 0 || done < total) return 'idle'
    const result = this.deps.repository.publish(work.id)
    if (result === 'not-ready') return 'idle'
    this.closeFile()
    this.active = null
    this.deps.onChanged()
    if (result === 'published') this.deps.onTextChanged(work.id)
    return 'again'
  }

  private fail(workId: string, gen: number, error: LiteratureBuildError): StepOutcome {
    this.deps.repository.failBuild(workId, gen, error)
    if (this.cached?.workId === workId) this.closeFile()
    this.deps.onChanged()
    return 'again'
  }

  private reportProgress(workId: string, gen: number, phase: LiteraturePartMethod): void {
    const counts = this.deps.repository.progress(workId, gen)
    if (counts.total > 0) this.deps.onProgress({ workId, phase, ...counts })
  }

  private setActive(active: { workId: string; phase: LiteraturePartMethod } | null): void {
    const changed = this.active?.workId !== active?.workId
    this.active = active
    if (changed) this.deps.onChanged()
  }

  private isMemoryBusy(): boolean {
    return (
      (this.deps.totalMemBytes ?? totalmem()) <= LOW_MEMORY_BYTES &&
      this.deps.isVectorPhaseRunning()
    )
  }

  private closeFile(): void {
    this.cached?.file.close()
    this.cached = null
  }

  private armIdleTimer(): void {
    if (this.stopped || this.idleTimer) return
    if (!this.cached && !this.hasWaiting()) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      this.closeFile()
      if (this.hasWaiting()) this.wake()
    }, IDLE_MS)
    this.idleTimer.unref?.()
  }

  private hasWaiting(): boolean {
    const { repository } = this.deps
    return repository.nextWork(true) !== null || repository.nextWithoutToc() !== null
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }
}

/** The longer of the text layer and the recognised text wins. */
function recognisedResult(
  part: LiteraturePart,
  recognised: { text: string; blank: boolean }
): LiteraturePartResult {
  const found = cleanLiteratureText(recognised.text)
  const text = found.length > part.text.length ? found : part.text
  if (text !== '') return { state: 'done', text }
  return { state: recognised.blank ? 'blank' : 'empty', text }
}
