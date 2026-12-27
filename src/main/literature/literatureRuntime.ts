import type Database from 'better-sqlite3'
import { shell } from 'electron'
import type { LiteratureProgress } from '../../shared/types/Literature'
import { getDataDir } from '../db/connection'
import { visionOcrBinaryPath } from '../ml/vision-ocr-binary'
import { resolveSearchModel } from '../search/searchModel'
import { LiteratureRepository } from '../db/repositories/LiteratureRepository'
import { notifyLiteratureChanged, notifyLiteratureTextChanged } from '../services/ChangeEvents'
import { sweepOrphanedLiterature } from '../services/StartupCleanupService'
import { getToolHealthService } from '../services/ToolHealthService'
import { sendToRenderer } from '../utils/ipc-helpers'
import { getLiteratureDir } from './literatureFiles'
import { LiteratureImport } from './LiteratureImport'
import { LiteratureLinkService } from './LiteratureLinkService'
import { LiteratureProcessor } from './LiteratureProcessor'
import { LiteratureService } from './LiteratureService'
import { VisionPageRecognizer } from './ocr/VisionPageRecognizer'
import { getReader } from './readers'

/** At most four progress pushes per second. */
const PROGRESS_INTERVAL_MS = 250
/** How long quitting waits for a running copy or step. */
const STOP_TIMEOUT_MS = 2_000

/** One service, import and processing lane per app (Epic #193). */
export interface LiteratureRuntime {
  service: LiteratureService
  links: LiteratureLinkService
  importer: LiteratureImport
  processor: LiteratureProcessor
  /** Aborts import and processing; resolves when both ended, at the latest after the timeout. */
  stop(timeoutMs?: number): Promise<void>
}

export interface LiteratureRuntimeOptions {
  queue: { isPausedForRecording(): boolean; hasActiveWork(): boolean }
  isVectorPhaseRunning(): boolean
  /** Tool check at start. */
  ready: Promise<unknown>
}

/** The latest value wins; it is sent at the end of each interval. */
function throttledProgress(): (progress: LiteratureProgress) => void {
  let latest: LiteratureProgress
  let timer: ReturnType<typeof setTimeout> | null = null
  return (progress) => {
    latest = progress
    timer ??= setTimeout(() => {
      timer = null
      sendToRenderer('literature:progress', latest)
    }, PROGRESS_INTERVAL_MS)
  }
}

let runtime: LiteratureRuntime | null = null

/**
 * Also cleans up what an earlier run left behind, so it has to run before the
 * IPC handlers are registered. Processing begins with `processor.start()`.
 */
export function initLiteratureRuntime(
  db: Database.Database,
  options: LiteratureRuntimeOptions
): LiteratureRuntime {
  const repository = new LiteratureRepository(db)
  const literatureDir = getLiteratureDir()
  const processor = new LiteratureProcessor({
    repository,
    literatureDir,
    getReader,
    recognizer: new VisionPageRecognizer({
      binaryPath: visionOcrBinaryPath,
      isBlocked: () => getToolHealthService()?.getState().tools.includes('ocr') ?? false
    }),
    isRecording: () => options.queue.isPausedForRecording(),
    hasActiveWork: () => options.queue.hasActiveWork(),
    isVectorPhaseRunning: options.isVectorPhaseRunning,
    ready: options.ready,
    onProgress: throttledProgress(),
    onChanged: () => notifyLiteratureChanged(),
    onTextChanged: notifyLiteratureTextChanged
  })
  const importer = new LiteratureImport({
    repository,
    literatureDir,
    getReader,
    changed: () => notifyLiteratureChanged(),
    wake: () => processor.wake()
  })
  const service = new LiteratureService(db, {
    literatureDir,
    processor,
    openPath: (path) => shell.openPath(path),
    searchModelId: () => resolveSearchModel()?.modelId ?? null
  })

  try {
    sweepOrphanedLiterature(getDataDir(), () => repository.ids())
    const finished = service.finishPendingDeletions()
    if (finished > 0) console.log(`[Literature] ${finished} interrupted removal(s) completed`)
  } catch (error) {
    console.error('[Literature] Cleanup at start failed:', error)
  }

  runtime = {
    service,
    links: new LiteratureLinkService(db),
    importer,
    processor,
    stop: async (timeoutMs = STOP_TIMEOUT_MS) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        Promise.all([importer.stop(), processor.stop()]),
        new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))
      ])
      clearTimeout(timer)
    }
  }
  return runtime
}

/** null as long as not initialised (tests, early start). */
export function getLiteratureRuntime(): LiteratureRuntime | null {
  return runtime
}
