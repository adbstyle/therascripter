import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Umstellung des ASR-Standards (Cohere Transcribe 2) und die Regel, dass ein
// neues Pflichtmodell einer Gruppe mit Slot Bestandsnutzer nicht aussperrt.

vi.mock('electron', () => ({
  app: { getPath: vi.fn().mockReturnValue('/tmp/therascript-test') },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) }
}))

vi.mock('../../db/connection', () => ({
  getDataDir: () => '/tmp/therascript-test'
}))

interface FakeStoreState {
  activeModels: Record<string, string | null>
  modelsDownloaded: boolean
  reconcileEvents: Array<Record<string, unknown>>
  installedModelVersions: Record<string, unknown>
  asrDefaultGeneration?: number
}

let storeState: FakeStoreState
const mockSettingsStore = {
  get: vi.fn((key: keyof FakeStoreState) => storeState[key]),
  set: vi.fn(<K extends keyof FakeStoreState>(key: K, value: FakeStoreState[K]) => {
    storeState = { ...storeState, [key]: value }
  })
}
vi.mock('../SettingsService', () => ({
  getSettings: () => mockSettingsStore,
  initSettings: () => mockSettingsStore
}))

let installedFiles: Set<string>
vi.mock('fs', () => {
  const fsMock = {
    existsSync: vi.fn((p: string) => installedFiles.has(p)),
    mkdirSync: vi.fn(),
    statSync: vi.fn(),
    unlinkSync: vi.fn(),
    rmSync: vi.fn()
  }
  return { ...fsMock, default: fsMock }
})

import { MODEL_DEFINITIONS, type ModelDefinition } from '../../../shared/model-catalog'
import { ASR_DEFAULT_GENERATION, ASR_DEFAULT_SWITCH } from '../../../shared/constants/asr-default'
import {
  applyAsrDefaultSwitch,
  checkRequiredAndActiveExist,
  getModelsToLoadOnFirstLaunch,
  getReconcileEvents,
  isModelVerified,
  reconcileActiveModels,
  recordInstalledVersion,
  setActiveModel
} from '../ModelDownloadService'

const MODELS_DIR = '/tmp/therascript-test/models'
const byId = (id: string): ModelDefinition => MODEL_DEFINITIONS.find((m) => m.id === id)!
const cohere = byId(ASR_DEFAULT_SWITCH.to)
const whisper = byId('whisper-large-v3-turbo')
const fineTune = byId('whisper-large-v3-turbo-german')

function freshState(over: Partial<FakeStoreState> = {}): void {
  storeState = {
    activeModels: {
      transcription: whisper.id,
      diarization: 'pyannote-suite',
      diarizationPipeline: 'pyannote/speaker-diarization-3.1',
      ner: 'flair-ner-german-large',
      ocr: 'apple-vision',
      summarization: null
    },
    modelsDownloaded: true,
    reconcileEvents: [],
    installedModelVersions: {},
    asrDefaultGeneration: 0,
    ...over
  }
  installedFiles = new Set()
}

function pretendInstalled(...defs: ModelDefinition[]): void {
  for (const d of defs) installedFiles.add(`${MODELS_DIR}/${d.checkPath}`)
}

/** Datei da UND Versions-Eintrag mit dem Katalog-Hash — wie nach dem Nachladen. */
function pretendVerified(def: ModelDefinition): void {
  pretendInstalled(def)
  recordInstalledVersion(def.id, def.sha256)
}

const pyannote = byId('pyannote-suite')
const ner = byId('flair-ner-german-large')
const idle = { isBusy: () => false }

beforeEach(() => {
  freshState()
  vi.clearAllMocks()
})

afterEach(() => {
  delete cohere.published
})

describe('neues Pflichtmodell einer Gruppe mit Slot (Ersteinrichtung)', () => {
  it('sperrt Bestandsnutzer mit installiertem Whisper nicht aus', () => {
    pretendInstalled(whisper, pyannote, ner)
    const ids = getModelsToLoadOnFirstLaunch(whisper.id).map((m) => m.id)
    expect(ids).not.toContain(cohere.id)
    expect(checkRequiredAndActiveExist(whisper.id, 'pyannote-suite')).toBe(true)
  })

  it('lädt es mit, wenn die Gruppe kein installiertes aktives Modell hat', () => {
    pretendInstalled(pyannote, ner)
    const ids = getModelsToLoadOnFirstLaunch(whisper.id).map((m) => m.id)
    expect(ids).toContain(cohere.id)
    expect(checkRequiredAndActiveExist(whisper.id, 'pyannote-suite')).toBe(false)
  })

  it('Whisper im Slot, aber nicht auf der Platte (Modellordner weg): nur Cohere, kein Whisper', () => {
    for (const asr of [whisper, fineTune]) {
      freshState({ modelsDownloaded: true })
      const ids = getModelsToLoadOnFirstLaunch(asr.id).map((m) => m.id)
      expect(ids[0]).toBe(cohere.id)
      expect(ids).not.toContain(asr.id)
      pretendInstalled(cohere, pyannote, ner)
      expect(checkRequiredAndActiveExist(asr.id, 'pyannote-suite')).toBe(true)
    }
  })

  it('auch ein installiertes Fine-Tune deckt die Gruppe', () => {
    pretendInstalled(fineTune, pyannote, ner)
    const ids = getModelsToLoadOnFirstLaunch(fineTune.id).map((m) => m.id)
    expect(ids).not.toContain(cohere.id)
  })

  it('ein fehlendes Pflichtmodell einer anderen Gruppe bleibt Pflicht', () => {
    pretendInstalled(whisper, ner)
    storeState.activeModels.diarization = null
    const ids = getModelsToLoadOnFirstLaunch(whisper.id).map((m) => m.id)
    expect(ids).toContain(pyannote.id)
  })
})

describe('isModelVerified', () => {
  it('Datei ohne Versions-Eintrag gilt nicht als geprüft', () => {
    pretendInstalled(cohere)
    expect(isModelVerified(cohere)).toBe(false)
  })

  it('Versions-Eintrag mit fremdem Hash gilt nicht als geprüft', () => {
    pretendInstalled(cohere)
    recordInstalledVersion(cohere.id, 'f'.repeat(64))
    expect(isModelVerified(cohere)).toBe(false)
  })

  it('Datei und Katalog-Hash: geprüft', () => {
    pretendVerified(cohere)
    expect(isModelVerified(cohere)).toBe(true)
  })
})

describe('applyAsrDefaultSwitch', () => {
  it('stellt genau einmal um und schreibt einen Hinweis', () => {
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)

    expect(applyAsrDefaultSwitch(idle)).toBe('switched')
    expect(storeState.activeModels.transcription).toBe(cohere.id)
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
    const events = getReconcileEvents()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      group: 'asr',
      fromModelId: whisper.id,
      toModelId: cohere.id,
      reason: 'default-changed',
      status: 'pending'
    })

    expect(applyAsrDefaultSwitch(idle)).toBe('done')
    expect(getReconcileEvents()).toHaveLength(1)
  })

  it('wer danach zurückwechselt, bleibt auf Whisper', () => {
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)
    applyAsrDefaultSwitch(idle)

    setActiveModel('asr', whisper.id)
    expect(applyAsrDefaultSwitch(idle)).toBe('done')
    expect(storeState.activeModels.transcription).toBe(whisper.id)
  })

  it('stellt auch vom Hochdeutsch-Fine-Tune um (ADR-011)', () => {
    storeState.activeModels.transcription = fineTune.id
    pretendInstalled(fineTune, pyannote, ner)
    pretendVerified(cohere)

    expect(applyAsrDefaultSwitch(idle)).toBe('switched')
    expect(storeState.activeModels.transcription).toBe(cohere.id)
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
    expect(getReconcileEvents()).toEqual([
      expect.objectContaining({
        fromModelId: fineTune.id,
        toModelId: cohere.id,
        reason: 'default-changed'
      })
    ])
  })

  it('ein Slot ohne Ausgangsmodell bleibt, nur der Zähler steigt', () => {
    storeState.activeModels.transcription = cohere.id
    pretendInstalled(pyannote, ner)
    pretendVerified(cohere)

    expect(applyAsrDefaultSwitch(idle)).toBe('kept')
    expect(storeState.activeModels.transcription).toBe(cohere.id)
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
    expect(getReconcileEvents()).toEqual([])
  })

  it('wartet, solange Cohere fehlt oder ungeprüft ist — der Zähler bleibt', () => {
    pretendInstalled(whisper, pyannote, ner)
    expect(applyAsrDefaultSwitch(idle)).toBe('waiting')
    pretendInstalled(cohere)
    expect(applyAsrDefaultSwitch(idle)).toBe('waiting')
    expect(storeState.asrDefaultGeneration).toBe(0)
    expect(storeState.activeModels.transcription).toBe(whisper.id)
  })

  it('wartet, solange eine Aufnahme oder Verarbeitung läuft', () => {
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)
    expect(applyAsrDefaultSwitch({ isBusy: () => true })).toBe('busy')
    expect(storeState.activeModels.transcription).toBe(whisper.id)
    expect(storeState.asrDefaultGeneration).toBe(0)
    expect(applyAsrDefaultSwitch(idle)).toBe('switched')
  })

  it('wartet, solange Cohere unveröffentlicht ist', () => {
    cohere.published = false
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)
    expect(applyAsrDefaultSwitch(idle)).toBe('waiting')
  })

  it('Neuinstallation (Zähler schon aktuell): kein Hinweis', () => {
    freshState({ asrDefaultGeneration: ASR_DEFAULT_GENERATION })
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)
    expect(applyAsrDefaultSwitch(idle)).toBe('done')
    expect(storeState.activeModels.transcription).toBe(whisper.id)
    expect(getReconcileEvents()).toEqual([])
  })

  it('der Reconciler faltet den Hinweis nicht weg, wenn Cohere später verschwindet', () => {
    pretendInstalled(whisper, pyannote, ner)
    pretendVerified(cohere)
    applyAsrDefaultSwitch(idle)

    installedFiles.delete(`${MODELS_DIR}/${cohere.checkPath}`)
    reconcileActiveModels()
    const reasons = getReconcileEvents().map((e) => e.reason)
    expect(reasons).toContain('default-changed')
    expect(reasons.length).toBe(2)
  })
})
