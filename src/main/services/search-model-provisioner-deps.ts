import { powerMonitor } from 'electron'
import { isPublished } from '../../shared/model-catalog'
import type { SearchAvailability, SearchModelState, SearchScope } from '../../shared/types/Search'
import type { SearchWorker } from '../search/SearchWorker'
import { sendToRenderer } from '../utils/ipc-helpers'
import {
  checkModelsExist,
  getSearchModelDefinition,
  isSearchModelInstalled
} from './ModelDownloadService'
import { ModelProvisioner } from './ModelProvisioner'
import {
  otherProvisionerDownloading,
  provisionerFreeBytes,
  recordingOrProcessing,
  provisionerInstall,
  registerProvisioner,
  removeProvisionerLeftovers
} from './model-provisioners'
import { getSearchRuntime, semanticAvailabilityOf, warmupSearch } from '../search/searchRuntime'
import { getSearchIndexService, type SearchIndexService } from '../search/SearchIndexService'

/** Event an den Renderer, sobald sich die Verfügbarkeit der Suche ändert. */
export const SEARCH_AVAILABILITY_CHANNEL = 'search:availabilityChanged'

let provisioner: ModelProvisioner | null = null

/**
 * Einmal beim Start (nach Reconcile) und VOR den übrigen Nachladern
 * (`initBackgroundModelProvisioners`): das Suchmodell lädt zuerst. Danach
 * getSearchModelProvisioner().
 */
export function initSearchModelProvisioner(): ModelProvisioner {
  provisioner = new ModelProvisioner({
    name: 'SearchModel',
    getModel: getSearchModelDefinition,
    isPublished,
    isInstalled: isSearchModelInstalled,
    setupComplete: checkModelsExist,
    isBusy: recordingOrProcessing,
    isOtherDownloadRunning: otherProvisionerDownloading,
    freeBytes: provisionerFreeBytes,
    install: provisionerInstall,
    removeLeftovers: removeProvisionerLeftovers,
    onStateChange: (model) =>
      onSearchModelStateChange(model, {
        worker: getSearchRuntime()?.worker ?? null,
        index: getSearchIndexService(),
        send: sendSearchAvailability
      }),
    now: () => new Date(),
    log: (message) => console.log(message),
    // Nach dem Ruhezustand einen fälligen Versuch nachholen
    subscribeResume: (listener) => powerMonitor.on('resume', listener)
  })
  registerProvisioner(provisioner)
  return provisioner
}

export function getSearchModelProvisioner(): ModelProvisioner | null {
  return provisioner
}

/**
 * Gemeinsame Verfügbarkeit der Suche: Stand des Suchmodells (Provisioner,
 * PR S2) und der Suche nach Bedeutung (Verarbeitung, Suchprozess; PR S4).
 */
export function getSearchAvailability(): SearchAvailability {
  const model = provisioner?.getState() ?? { status: 'unpublished' }
  const runtime = getSearchRuntime()
  if (!runtime) return { model, semantic: 'model-missing' }
  const availability: SearchAvailability = {
    model,
    semantic: semanticAvailabilityOf(runtime.worker.getState())
  }
  const message = runtime.worker.getMessage()
  if (message) availability.semanticMessage = message
  return availability
}

/**
 * Modell-Zustand vom Provisioner: ist das Modell (neu) bereit, gelten
 * angehaltene Starts nicht mehr und die Vektorphase läuft sofort an (Bestand,
 * #210 AK 1) — ohne auf den nächsten Takt zu warten. Danach das Event.
 */
export function onSearchModelStateChange(
  model: SearchModelState,
  deps: {
    worker: Pick<SearchWorker, 'resetStartFailures' | 'refreshState'> | null
    index: Pick<SearchIndexService, 'maybeStartVectorPhase'> | null
    send: () => void
  }
): void {
  if (model.status === 'ready') {
    deps.worker?.resetStartFailures()
    deps.index?.maybeStartVectorPhase()
  }
  deps.send()
}

let lastSentAvailability = ''

/**
 * Event `search:availabilityChanged` — nur, wenn sich die Nutzlast ändert
 * (während der Aufbereitung wechselt der Suchprozess pro Batch zwischen
 * `busy` und `ready`; für die Oberfläche ist das derselbe Stand).
 */
export function sendSearchAvailability(): void {
  const availability = getSearchAvailability()
  const key = JSON.stringify(availability)
  if (key === lastSentAvailability) return
  lastSentAvailability = key
  sendToRenderer(SEARCH_AVAILABILITY_CHANNEL, availability)
}

/** Nur für Tests. */
export function resetSentAvailabilityForTests(): void {
  lastSentAvailability = ''
}

/**
 * `search:open`: beim Öffnen der Suche das Suchmodell und parallel die
 * Vektoren vorladen (#209 AK 16) — nur, wenn die Suche nach Bedeutung gerade
 * möglich ist — und den Stand sofort liefern (dann meist `loading`); das
 * Ende des Ladens meldet `search:availabilityChanged`.
 */
export function openSearch(scope?: SearchScope): SearchAvailability {
  const runtime = getSearchRuntime()
  if (runtime) void warmupSearch(runtime, scope)
  return getSearchAvailability()
}
