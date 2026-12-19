import { rmSync, statfsSync } from 'fs'
import { join } from 'path'
import { powerMonitor } from 'electron'
import { isPublished, MODEL_DEFINITIONS, type ModelDefinition } from '../../shared/model-catalog'
import type { SearchModelState } from '../../shared/types/Search'
import { getActiveSessionId } from '../ipc/recording-handlers'
import {
  notifyBackgroundModelState,
  notifyModelCatalogChanged,
  notifyReconcileEventsChanged
} from '../ipc/model-reconcile-handlers'
import {
  applyAsrDefaultSwitch,
  checkModelsExist,
  getModelsDir,
  installCatalogModel,
  isModelVerified,
  type ModelInstallOptions,
  type ModelInstallResult
} from './ModelDownloadService'
import { ModelProvisioner, PROVISION_BUSY_RECHECK_MS } from './ModelProvisioner'
import { getTaskQueue } from './TaskQueueService'
import { getAppUpdateService } from './app-update-deps'

/**
 * Alle Nachlader der App (`ModelProvisioner`, eine Instanz pro Modell): das
 * Suchmodell (`search-model-provisioner-deps.ts`) und die Modelle mit
 * `backgroundDownload` im Katalog (Cohere Transcribe 2). Gestartet in der
 * Reihenfolge der Anmeldung (Suchmodell zuerst); wer gerade lädt, lädt zu
 * Ende, die anderen warten (`waiting`/`queued`) und prüfen jede Minute — nie
 * zwei Downloads nebeneinander.
 */
const registry: ModelProvisioner[] = []
let backgroundProvisioners = new Map<string, ModelProvisioner>()
let installsRunning = 0
let switchTimer: ReturnType<typeof setTimeout> | null = null

/** Aufnahme läuft, oder die Warteschlange arbeitet bzw. hat Wartendes. */
export function recordingOrProcessing(): boolean {
  if (getActiveSessionId() !== null) return true
  try {
    return getTaskQueue().hasWork()
  } catch {
    return false
  }
}

/** `isOtherDownloadRunning` eines Nachladers: ein anderer lädt gerade. */
export function otherProvisionerDownloading(): boolean {
  return installsRunning > 0
}

/** installCatalogModel, gezählt — solange es läuft, wartet jeder andere Nachlader. */
export async function provisionerInstall(
  def: ModelDefinition,
  opts: ModelInstallOptions
): Promise<ModelInstallResult> {
  installsRunning++
  try {
    return await installCatalogModel(def, opts)
  } finally {
    installsRunning--
  }
}

export function provisionerFreeBytes(): number | null {
  try {
    const stats = statfsSync(getModelsDir())
    return stats.bavail * stats.bsize
  } catch {
    return null
  }
}

/**
 * Reste eines eigenen Downloads, die nicht mehr gebraucht werden: beim Archiv
 * `models/<id>.tar.gz(.partial)`, bei der flachen Datei nur ihr `.partial` —
 * die Datei selbst ist das Modell.
 */
export function provisionerLeftovers(modelsDir: string, def: ModelDefinition): string[] {
  if (def.archive === true) {
    const archive = join(modelsDir, `${def.id}.tar.gz`)
    return [archive, `${archive}.partial`]
  }
  return [`${join(modelsDir, def.relativePath)}.partial`]
}

export function removeProvisionerLeftovers(def: ModelDefinition): void {
  for (const path of provisionerLeftovers(getModelsDir(), def)) rmSync(path, { force: true })
}

/** Ein Nachlader kommt in die Liste — der zuerst eingetragene lädt zuerst. */
export function registerProvisioner(provisioner: ModelProvisioner): void {
  registry.push(provisioner)
}

/** Modelle, die ausser dem Suchmodell im Hintergrund nachgeladen werden. */
export function backgroundModelDefinitions(): ModelDefinition[] {
  return MODEL_DEFINITIONS.filter((m) => m.backgroundDownload === true && m.group !== 'search')
}

/**
 * Einmal beim Start, nach dem Suchmodell (`initSearchModelProvisioner`): ein
 * Nachlader pro `backgroundDownload`-Modell. Ist eins (neu) bereit, läuft die
 * Umstellung des ASR-Standards, und ein schon zusammengestelltes Update wird
 * neu berechnet (es enthält das Modell sonst womöglich noch).
 */
export function initBackgroundModelProvisioners(): ModelProvisioner[] {
  const created = backgroundModelDefinitions().map((def) => {
    const provisioner = new ModelProvisioner({
      name: `Model ${def.id}`,
      getModel: () => def,
      isPublished,
      isInstalled: () => isModelVerified(def),
      setupComplete: checkModelsExist,
      isBusy: recordingOrProcessing,
      isOtherDownloadRunning: otherProvisionerDownloading,
      freeBytes: provisionerFreeBytes,
      install: provisionerInstall,
      removeLeftovers: removeProvisionerLeftovers,
      onStateChange: (state) => onBackgroundModelState(def, state),
      now: () => new Date(),
      log: (message) => console.log(message),
      subscribeResume: (listener) => powerMonitor.on('resume', listener)
    })
    registerProvisioner(provisioner)
    return provisioner
  })
  backgroundProvisioners = new Map(created.map((p, i) => [backgroundModelDefinitions()[i].id, p]))
  return created
}

/** Zustand des Nachladers eines `backgroundDownload`-Modells (Einstellungen → Modelle). */
export function getBackgroundModelState(id: string): SearchModelState | null {
  return backgroundProvisioners.get(id)?.getState() ?? null
}

function onBackgroundModelState(def: ModelDefinition, state: SearchModelState): void {
  notifyBackgroundModelState(def.id, state)
  if (state.status !== 'ready') return
  notifyModelCatalogChanged()
  if (def.group === 'asr') runAsrDefaultSwitch()
  getAppUpdateService()?.handleModelsChanged()
}

/** Nach dem Start und nach der Ersteinrichtung: alle Nachlader in ihrer Rangfolge. */
export function startModelProvisioners(): void {
  for (const provisioner of registry) provisioner.start()
}

/** Beim Beenden (runQuitCleanup): Timer weg, laufende Downloads abbrechen. */
export function stopModelProvisioners(): void {
  for (const provisioner of registry) provisioner.stop()
  if (switchTimer) clearTimeout(switchTimer)
  switchTimer = null
}

/**
 * Umstellung des ASR-Standards versuchen (`applyAsrDefaultSwitch`). Läuft
 * gerade eine Aufnahme oder Verarbeitung, in einer Minute erneut. Ein Download
 * eines Nachladers hält die Umstellung nicht auf.
 */
export function runAsrDefaultSwitch(): void {
  if (switchTimer) clearTimeout(switchTimer)
  switchTimer = null
  let result: ReturnType<typeof applyAsrDefaultSwitch>
  try {
    result = applyAsrDefaultSwitch({ isBusy: recordingOrProcessing })
  } catch (err) {
    console.error('[asr-default] Umstellung gescheitert', err)
    return
  }
  if (result === 'switched') {
    notifyReconcileEventsChanged()
    notifyModelCatalogChanged()
  }
  if (result === 'busy') {
    switchTimer = setTimeout(runAsrDefaultSwitch, PROVISION_BUSY_RECHECK_MS)
    switchTimer.unref?.()
  }
}

/** Nur für Tests. */
export function resetModelProvisionersForTests(): void {
  registry.length = 0
  backgroundProvisioners = new Map()
  installsRunning = 0
  if (switchTimer) clearTimeout(switchTimer)
  switchTimer = null
}
