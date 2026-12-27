import type Database from 'better-sqlite3'
import { join } from 'path'
import { app } from 'electron'
import { SearchWorker, type SearchWorkerDeps, type ToolCheckOutcome } from './SearchWorker'
import { VectorStore } from './VectorStore'
import { resolveSearchModel } from './searchModel'
import { NoteVectorStore } from './NoteVectorStore'
import { onNoteIndexed } from './noteIndex'
import { LiteratureIndex } from './LiteratureIndex'
import { LiteratureVectorStore } from './LiteratureVectorStore'
import { LiteratureIndexRepository } from '../db/repositories/LiteratureIndexRepository'
import { LiteratureLinkRepository } from '../db/repositories/LiteratureLinkRepository'
import { resolvePythonSidecar } from '../ml/resolve-python'
import { getToolHealthService } from '../services/ToolHealthService'
import {
  notifyLiteratureChanged,
  onLiteratureDeleted,
  onLiteratureTextChanged,
  onNotesDeleted,
  onSessionsDeleted
} from '../services/ChangeEvents'
import type { VectorPhaseDeps } from './SearchIndexService'
import type { SemanticSearchDeps } from './SearchService'
import type {
  SearchProcessState,
  SearchScope,
  SemanticAvailability
} from '../../shared/types/Search'

/**
 * Laufzeit der Suche nach Bedeutung (Epic #192, PR S4): EIN Suchprozess und
 * EIN Vektorspeicher pro App, verdrahtet mit Warteschlange, Löschpfad und
 * Renderer. Initialisiert in main/index.ts.
 */

/** Python für den Suchdienst — in der Entwicklung über THERASCRIPT_SEARCH_PYTHON wählbar. */
export function resolveSearchCommand(): { bin: string; args: string[] } {
  const override = process.env.THERASCRIPT_SEARCH_PYTHON
  if (override && !app.isPackaged) {
    return { bin: override, args: [join(app.getAppPath(), 'python_sidecar', 'search_service.py')] }
  }
  return resolvePythonSidecar('search_service.py')
}

/**
 * Nach einem SIGKILL von aussen: blockiert macOS das Python-Werkzeug? (#168)
 * 'repaired' = Therascript hat die Blockade eben behoben → sofort neu versuchen.
 */
async function checkPythonBlocked(): Promise<ToolCheckOutcome> {
  return (await getToolHealthService()?.recheck('python')) ?? 'none'
}

export interface SearchRuntime {
  worker: SearchWorker
  store: VectorStore
  noteStore: VectorStore
  literatureStore: LiteratureVectorStore
  /** Whether a dossier has linked Fachliteratur (decides the loading on open). */
  hasLinkedLiterature: (dossierId: string) => boolean
  /** Für SearchIndexService. */
  literatureIndex: LiteratureIndex
  /** Für SearchService. */
  semanticDeps: SemanticSearchDeps
  /** Für SearchIndexService. */
  vectorPhaseDeps: VectorPhaseDeps
  dispose: () => void
}

export interface SearchRuntimeOptions {
  isProcessingActive: () => boolean
  onStateChange?: (state: SearchProcessState) => void
  /** Werkzeug-Prüfung beim Start (startToolCheck) — erst danach startet Python. */
  startGate?: () => Promise<unknown>
  /** Tests: Abweichungen vom Standard (Fake-Dienst, kürzere Zeiten). */
  workerOverrides?: Partial<SearchWorkerDeps>
}

let runtime: SearchRuntime | null = null

export function createSearchRuntime(
  db: Database.Database,
  options: SearchRuntimeOptions
): SearchRuntime {
  const resolveModel = options.workerOverrides?.resolveModel ?? resolveSearchModel
  const worker = new SearchWorker({
    resolveModel,
    resolveCommand: resolveSearchCommand,
    isProcessingActive: options.isProcessingActive,
    checkToolBlocked: checkPythonBlocked,
    startGate: options.startGate,
    ...options.workerOverrides
  })
  const store = new VectorStore(db)
  const noteStore = new NoteVectorStore(db)
  const literatureStore = new LiteratureVectorStore(db)
  const literatureIndex = new LiteratureIndex({
    db,
    repo: new LiteratureIndexRepository(db),
    resolveModel,
    embedDocuments: (texts) => worker.embedDocuments(texts),
    lastUserSearchAt: () => worker.lastUserSearchAt(),
    onVectorsChanged: (workId) => literatureStore.refreshSession(workId),
    onChanged: () => notifyLiteratureChanged()
  })
  const unsubscribers: Array<() => void> = []
  if (options.onStateChange) unsubscribers.push(worker.onStateChange(options.onStateChange))
  // Arbeitsspeicher frei mit dem Suchprozess (#209 AK 17) — ausser beim
  // Neustart wegen Speicherwachstum, dort folgt der nächste Start sofort
  unsubscribers.push(
    worker.onStopped((reason) => {
      if (reason === 'memory') return
      store.release()
      noteStore.release()
      literatureStore.release()
    })
  )
  unsubscribers.push(
    onLiteratureDeleted((ids) => {
      literatureIndex.noteWorksDeleted(ids)
      for (const id of ids) literatureStore.removeSession(id)
    })
  )
  // The vectors of the replaced text are no longer valid
  unsubscribers.push(onLiteratureTextChanged((id) => literatureStore.removeSession(id)))
  // Gelöschte bzw. zum Löschen markierte Sitzungen sofort aus dem Speicher
  unsubscribers.push(
    onSessionsDeleted((ids) => {
      for (const id of ids) store.removeSession(id)
    })
  )
  unsubscribers.push(
    onNotesDeleted((ids) => {
      for (const id of ids) noteStore.removeSession(id)
    })
  )
  unsubscribers.push(onNoteIndexed((id) => noteStore.refreshSession(id)))
  return {
    worker,
    store,
    noteStore,
    literatureStore,
    hasLinkedLiterature: (dossierId) =>
      new LiteratureLinkRepository(db).countInDossier(dossierId) > 0,
    literatureIndex,
    semanticDeps: {
      embedQuery: (text) => worker.embedQuery(text),
      getState: () => worker.getState(),
      getUserReason: () => worker.getUserReason(),
      store,
      noteStore,
      resolveModel
    },
    vectorPhaseDeps: {
      resolveModel,
      isProcessingActive: options.isProcessingActive,
      embedDocuments: (texts) => worker.embedDocuments(texts),
      onSessionVectorsChanged: (id) => store.refreshSession(id),
      onTick: () => worker.refreshState(),
      onActiveChange: (active) => worker.setIndexing(active)
    },
    dispose: () => {
      for (const off of unsubscribers) off()
    }
  }
}

/**
 * Hook vor jedem Task der Warteschlange: Suchprozess beenden und Vektorphase
 * abbrechen und den laufenden Schritt der Fachliteratur abwarten; der Task
 * beginnt erst, wenn alles erledigt ist (#209 AK 17, #278).
 * Obergrenze: LineProcess gilt spätestens nach SIGKILL + Frist als beendet.
 */
export function createBeforeTaskHook(
  rt: Pick<SearchRuntime, 'worker'>,
  index: { abortVectorPhase: () => Promise<void> },
  literature: { waitForStep: () => Promise<void> }
): () => Promise<void> {
  return async () => {
    await Promise.all([
      rt.worker.stop('processing'),
      index.abortVectorPhase(),
      literature.waitForStep()
    ])
  }
}

export function initSearchRuntime(
  db: Database.Database,
  options: SearchRuntimeOptions
): SearchRuntime {
  runtime?.dispose()
  runtime = createSearchRuntime(db, options)
  return runtime
}

/** null, solange nicht initialisiert (Tests, früher Start). */
export function getSearchRuntime(): SearchRuntime | null {
  return runtime
}

/** Nur für Tests. */
export function resetSearchRuntimeForTests(): void {
  runtime?.dispose()
  runtime = null
}

/** Prozesszustand → `SearchAvailability.semantic`. */
export function semanticAvailabilityOf(state: SearchProcessState): SemanticAvailability {
  switch (state.reason) {
    case 'processing':
      return 'unavailable-processing'
    case 'model-missing':
      return 'model-missing'
    case 'tool-blocked':
      return 'tool-blocked'
    case 'error':
      return 'error'
    default:
      return state.phase === 'starting' ? 'loading' : 'ready'
  }
}

function needsLiterature(rt: SearchRuntime, scope: SearchScope): boolean {
  switch (scope.kind) {
    case 'all':
      return false
    case 'library':
    case 'work':
      return true
    case 'dossier':
      return rt.hasLinkedLiterature(scope.dossierId)
    default: {
      const unknown: never = scope
      throw new Error(`Unknown search scope: ${String(unknown)}`)
    }
  }
}

/**
 * Vorladen beim Öffnen der Suche (#209 AK 16, über `search:open`): das Modell
 * und parallel die Vektoren — beides nur, wenn die Suche nach Bedeutung
 * gerade möglich ist. Erfüllt sich mit dem Prozesszustand, sobald der Start
 * entschieden ist; wirft nie. Der Start setzt die Phase `starting` noch
 * synchron, ein direkt danach gelesener Stand meldet also `loading`.
 */
export async function warmupSearch(
  rt: SearchRuntime,
  scope: SearchScope = { kind: 'all' }
): Promise<SearchProcessState> {
  const model = rt.semanticDeps.resolveModel()
  const reason = rt.worker.getUserReason()
  // Auch nach einem Fehler (nach der Pause) einen Neustart versuchen
  if (reason !== 'processing' && reason !== 'model-missing' && model) {
    const loading = Promise.all([
      rt.store.load(model.modelId),
      rt.noteStore.load(model.modelId),
      // The search over all entries costs no memory for the literature
      needsLiterature(rt, scope) ? rt.literatureStore.load(model.modelId) : undefined
    ]).catch((error) => {
      console.error('[Search] Vektoren nicht geladen:', error)
    })
    try {
      await rt.worker.ensureStarted('warmup')
    } catch {
      // Grund steht im Zustand
    }
    await loading
  }
  return rt.worker.getState()
}
