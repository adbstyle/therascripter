import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: vi.fn().mockReturnValue('/tmp/therascript-test') },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) },
  powerMonitor: { on: vi.fn() },
  ipcMain: { handle: vi.fn() }
}))

let activeSession: string | null = null
vi.mock('../../ipc/recording-handlers', () => ({
  getActiveSessionId: () => activeSession
}))

let queueHasWork = false
vi.mock('../TaskQueueService', () => ({
  getTaskQueue: () => ({ hasWork: () => queueHasWork })
}))

const notifyReconcileEventsChanged = vi.fn()
const notifyModelCatalogChanged = vi.fn()
const notifyBackgroundModelState = vi.fn()
vi.mock('../../ipc/model-reconcile-handlers', () => ({
  notifyReconcileEventsChanged: () => notifyReconcileEventsChanged(),
  notifyModelCatalogChanged: () => notifyModelCatalogChanged(),
  notifyBackgroundModelState: (id: string, state: unknown) => notifyBackgroundModelState(id, state)
}))

const handleModelsChanged = vi.fn()
vi.mock('../app-update-deps', () => ({
  getAppUpdateService: () => ({ handleModelsChanged })
}))

let installImpl: () => Promise<unknown> = async () => ({ ok: true, installed: true })
let switchResult = 'done'
const applyAsrDefaultSwitch = vi.fn((_opts: unknown) => switchResult)
vi.mock('../ModelDownloadService', () => ({
  applyAsrDefaultSwitch: (opts: unknown) => applyAsrDefaultSwitch(opts),
  checkModelsExist: () => true,
  getModelsDir: () => '/models',
  installCatalogModel: () => installImpl(),
  isModelVerified: () => false
}))

import {
  backgroundModelDefinitions,
  getBackgroundModelState,
  initBackgroundModelProvisioners,
  startModelProvisioners,
  stopModelProvisioners,
  otherProvisionerDownloading,
  provisionerInstall,
  provisionerLeftovers,
  recordingOrProcessing,
  resetModelProvisionersForTests,
  runAsrDefaultSwitch
} from '../model-provisioners'
import { PROVISION_BUSY_RECHECK_MS } from '../ModelProvisioner'
import type { ModelDefinition } from '../../../shared/model-catalog'

const def = (over: Partial<ModelDefinition>): ModelDefinition =>
  ({
    id: 'x',
    label: 'x',
    url: 'https://cdn/x',
    relativePath: 'x',
    checkPath: 'x/READY',
    sizeBytes: 1,
    sha256: 'a'.repeat(64),
    ...over
  }) as ModelDefinition

beforeEach(() => {
  resetModelProvisionersForTests()
  activeSession = null
  queueHasWork = false
  switchResult = 'done'
  installImpl = async () => ({ ok: true, installed: true })
  vi.clearAllMocks()
})

describe('Nachlader nie nebeneinander', () => {
  it('während ein Download läuft, gilt jeder andere Nachlader als beschäftigt', async () => {
    let finish!: () => void
    installImpl = () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, installed: true })
      })
    expect(otherProvisionerDownloading()).toBe(false)
    const running = provisionerInstall(def({}), { signal: { aborted: false } })
    expect(otherProvisionerDownloading()).toBe(true)
    // Die Umstellung des ASR-Standards hält ein Download nicht auf
    expect(recordingOrProcessing()).toBe(false)
    finish()
    await running
    expect(otherProvisionerDownloading()).toBe(false)
  })

  it('auch ein Download, der wirft, gibt die Sperre frei', async () => {
    installImpl = async () => {
      throw new Error('kaputt')
    }
    await expect(provisionerInstall(def({}), { signal: { aborted: false } })).rejects.toThrow(
      'kaputt'
    )
    expect(otherProvisionerDownloading()).toBe(false)
  })

  it('Aufnahme oder Verarbeitung: beschäftigt', () => {
    activeSession = 's1'
    expect(recordingOrProcessing()).toBe(true)
    expect(otherProvisionerDownloading()).toBe(false)
    activeSession = null
    queueHasWork = true
    expect(recordingOrProcessing()).toBe(true)
  })
})

describe('provisionerLeftovers', () => {
  it('Archiv: Archiv und .partial im Modellordner', () => {
    expect(provisionerLeftovers('/m', def({ id: 's', archive: true }))).toEqual([
      '/m/s.tar.gz',
      '/m/s.tar.gz.partial'
    ])
  })

  it('flache Datei: nur ihr .partial — nie die Datei selbst', () => {
    expect(
      provisionerLeftovers('/m', def({ id: 'c', relativePath: 'asr/c.gguf', archive: false }))
    ).toEqual(['/m/asr/c.gguf.partial'])
  })
})

describe('backgroundModelDefinitions', () => {
  it('enthält Cohere Transcribe 2, nicht das Suchmodell', () => {
    const ids = backgroundModelDefinitions().map((m) => m.id)
    expect(ids).toContain('cohere-transcribe-2')
    expect(ids.every((id) => !id.startsWith('embeddinggemma'))).toBe(true)
  })
})

describe('Zustand für Einstellungen → Modelle', () => {
  it('jeder Zustandswechsel geht ans Fenster, abrufbar pro Modell', async () => {
    initBackgroundModelProvisioners()
    expect(getBackgroundModelState('cohere-transcribe-2')).not.toBeNull()
    expect(getBackgroundModelState('whisper-large-v3-turbo')).toBeNull()

    startModelProvisioners()
    await vi.waitFor(() =>
      expect(notifyBackgroundModelState).toHaveBeenCalledWith(
        'cohere-transcribe-2',
        expect.objectContaining({ status: expect.any(String) })
      )
    )
    stopModelProvisioners()
  })
})

describe('runAsrDefaultSwitch', () => {
  it('meldet einen neuen Hinweis an das offene Fenster', () => {
    switchResult = 'switched'
    runAsrDefaultSwitch()
    expect(notifyReconcileEventsChanged).toHaveBeenCalledTimes(1)
    expect(notifyModelCatalogChanged).toHaveBeenCalledTimes(1)
  })

  it('ohne Umstellung kein Hinweis und kein Neuladen', () => {
    switchResult = 'waiting'
    runAsrDefaultSwitch()
    expect(notifyReconcileEventsChanged).not.toHaveBeenCalled()
    expect(notifyModelCatalogChanged).not.toHaveBeenCalled()
  })

  it('beschäftigt: nach einer Minute erneut', () => {
    vi.useFakeTimers()
    try {
      switchResult = 'busy'
      runAsrDefaultSwitch()
      expect(applyAsrDefaultSwitch).toHaveBeenCalledTimes(1)
      switchResult = 'switched'
      vi.advanceTimersByTime(PROVISION_BUSY_RECHECK_MS)
      expect(applyAsrDefaultSwitch).toHaveBeenCalledTimes(2)
      expect(notifyReconcileEventsChanged).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(PROVISION_BUSY_RECHECK_MS * 3)
      expect(applyAsrDefaultSwitch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ein Fehler bei der Umstellung bricht den Start nicht ab', () => {
    applyAsrDefaultSwitch.mockImplementationOnce(() => {
      throw new Error('Store kaputt')
    })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => runAsrDefaultSwitch()).not.toThrow()
    spy.mockRestore()
  })
})
