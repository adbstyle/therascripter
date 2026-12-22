import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Mocks ────────────────────────────────────────────────────────────────────

interface ActiveModels {
  transcription: string | null
  diarization: string | null
  diarizationPipeline: string
  ner: string | null
  ocr: string
  summarization: string | null
}

interface FakeStoreState {
  activeModels: ActiveModels
  reconcileEvents: unknown[]
  dismissedManifestVersions: unknown[]
  installedModelVersions: Record<string, unknown>
  modelsDownloaded?: boolean
  microphoneWasGranted?: boolean
  asrDefaultGeneration?: number
  diarizationDefaultGeneration?: number
}

let storeState: FakeStoreState

// electron-store constructor is called inside initSettings; mock it to read
// from / write to the fake state above so the test can introspect post-init.
vi.mock('electron-store', () => {
  return {
    default: class MockStore {
      get<K extends keyof FakeStoreState>(key: K): FakeStoreState[K] {
        return storeState[key]
      }
      delete(key: string): void {
        storeState = { ...storeState }
        delete (storeState as unknown as Record<string, unknown>)[key]
      }
      set<K extends keyof FakeStoreState>(key: K, value: FakeStoreState[K]): void {
        storeState = { ...storeState, [key]: value }
      }
    }
  }
})

// initSettings reads getModelDefinitions for the known-id sets; let it use
// the real catalog (deterministic, no env required). Only the disk check is
// stubbed: which model files exist.
const installed = new Set<string>()
vi.mock('../ModelDownloadService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ModelDownloadService')>()
  return { ...actual, isModelInstalled: (id: string) => installed.has(id) }
})

// ─── Import after mocks ───────────────────────────────────────────────────────

import { initSettings, _resetSettingsForTests } from '../SettingsService'
import { ASR_DEFAULT_GENERATION } from '../../../shared/constants/asr-default'
import { DIARIZATION_DEFAULT_GENERATION } from '../../../shared/validation/model-catalog-schemas'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function freshState(over: Partial<FakeStoreState> = {}): void {
  storeState = {
    activeModels: {
      transcription: 'whisper-large-v3-turbo',
      diarization: 'pyannote-suite',
      diarizationPipeline: 'pyannote/speaker-diarization-3.1',
      ner: 'flair-ner-german-large',
      ocr: 'apple-vision',
      summarization: 'gemma-4-e2b-summarization'
    },
    reconcileEvents: [],
    dismissedManifestVersions: [],
    installedModelVersions: {},
    ...over
  }
}

beforeEach(() => {
  freshState()
  _resetSettingsForTests()
  vi.clearAllMocks()
})

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('initSettings — Issue #84 boot-loop regression guard', () => {
  it('preserves a null ner slot (post-reconciler state) instead of resetting it', () => {
    // Reconciler from the previous boot cleared ner because the model file
    // was missing. A naive "unknown value → reset" guard would now overwrite
    // null with the catalog default, only to have the reconciler clear it
    // again on the next launch — emitting a fresh ReconcileEvent every boot.
    freshState({
      activeModels: {
        transcription: 'whisper-large-v3-turbo',
        diarization: 'pyannote-suite',
        diarizationPipeline: 'pyannote/speaker-diarization-3.1',
        ner: null,
        ocr: 'apple-vision',
        summarization: 'gemma-4-e2b-summarization'
      }
    })

    initSettings()

    expect(storeState.activeModels.ner).toBeNull()
  })

  it('preserves a null diarization slot (Story C invariant, regression guard)', () => {
    freshState({
      activeModels: {
        transcription: 'whisper-large-v3-turbo',
        diarization: null,
        diarizationPipeline: 'pyannote/speaker-diarization-3.1',
        ner: 'flair-ner-german-large',
        ocr: 'apple-vision',
        summarization: 'gemma-4-e2b-summarization'
      }
    })

    initSettings()

    expect(storeState.activeModels.diarization).toBeNull()
  })

  it('still resets a truly unknown ner string back to the catalog default', () => {
    freshState({
      activeModels: {
        transcription: 'whisper-large-v3-turbo',
        diarization: 'pyannote-suite',
        diarizationPipeline: 'pyannote/speaker-diarization-3.1',
        // Legacy ID from a reverted multi-backend iteration; the migration
        // SHOULD reset this so AnonymizationService does not abort.
        ner: 'ai4privacy/gliner',
        ocr: 'apple-vision',
        summarization: 'gemma-4-e2b-summarization'
      }
    })

    initSettings()

    expect(storeState.activeModels.ner).toBe('flair-ner-german-large')
  })
})

describe('initSettings — Mikrofon-Bestandsmigration (Issue #161)', () => {
  it('stuft Installationen mit geladenen Modellen einmalig als «war erlaubt» ein', () => {
    freshState({ modelsDownloaded: true })
    initSettings()
    expect(storeState.microphoneWasGranted).toBe(true)
  })

  it('startet frische Installationen mit «nie erteilt»', () => {
    freshState({ modelsDownloaded: false })
    initSettings()
    expect(storeState.microphoneWasGranted).toBe(false)
  })

  it('überschreibt einen gespeicherten Wert nicht', () => {
    freshState({ modelsDownloaded: true, microphoneWasGranted: false })
    initSettings()
    expect(storeState.microphoneWasGranted).toBe(false)
  })
})

describe('initSettings — Umstellung des ASR-Standards', () => {
  it('Bestandsinstallationen starten bei 0 — die Umstellung steht noch aus', () => {
    freshState({ modelsDownloaded: true })
    initSettings()
    expect(storeState.asrDefaultGeneration).toBe(0)
  })

  it('Neuinstallationen (Slot schon auf dem neuen Standard) starten auf dem aktuellen Stand', () => {
    freshState({ modelsDownloaded: false })
    storeState.activeModels.transcription = 'cohere-transcribe-2'
    initSettings()
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
  })

  it('abgebrochene Ersteinrichtung einer älteren Version (Whisper im Slot) zählt als Neuinstallation', () => {
    freshState({ modelsDownloaded: false })
    initSettings()
    expect(storeState.activeModels.transcription).toBe('cohere-transcribe-2')
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
  })

  it('Bestand behält Whisper im Slot — die Umstellung macht applyAsrDefaultSwitch', () => {
    freshState({ modelsDownloaded: true })
    initSettings()
    expect(storeState.activeModels.transcription).toBe('whisper-large-v3-turbo')
  })

  it('abgebrochene Ersteinrichtung mit gewähltem Fine-Tune bekommt ebenfalls Cohere', () => {
    freshState({ modelsDownloaded: false })
    storeState.activeModels.transcription = 'whisper-large-v3-turbo-german'
    initSettings()
    expect(storeState.activeModels.transcription).toBe('cohere-transcribe-2')
  })

  it('Whisper im Slot UND auf der Platte, aber ohne modelsDownloaded: Bestand, kein Aussperren', () => {
    freshState({ modelsDownloaded: false })
    installed.add('whisper-large-v3-turbo')
    try {
      initSettings()
    } finally {
      installed.clear()
    }
    expect(storeState.activeModels.transcription).toBe('whisper-large-v3-turbo')
    expect(storeState.asrDefaultGeneration).toBe(0)
  })

  it('überschreibt einen gespeicherten Wert nicht', () => {
    freshState({ modelsDownloaded: true, asrDefaultGeneration: ASR_DEFAULT_GENERATION })
    initSettings()
    expect(storeState.asrDefaultGeneration).toBe(ASR_DEFAULT_GENERATION)
  })
})

describe('initSettings — Diarization-Standard community-1 (einmalige Umstellung)', () => {
  const PIPELINE_31 = 'pyannote/speaker-diarization-3.1'
  const COMMUNITY_1 = 'pyannote/speaker-diarization-community-1'

  const withPipeline = (diarizationPipeline: string, diarization = 'pyannote-suite') => ({
    activeModels: {
      transcription: 'cohere-transcribe-2',
      diarization,
      diarizationPipeline,
      ner: 'flair-ner-german-large',
      ocr: 'apple-vision',
      summarization: null
    }
  })

  it('stellt einen Bestand mit dem alten Standard 3.1 auf community-1 um', () => {
    freshState(withPipeline(PIPELINE_31))

    initSettings()

    expect(storeState.activeModels.diarizationPipeline).toBe(COMMUNITY_1)
    expect(storeState.diarizationDefaultGeneration).toBe(DIARIZATION_DEFAULT_GENERATION)
  })

  it('lässt 3.1 stehen, wenn die Umstellung schon erledigt ist (bewusst zurückgewechselt)', () => {
    freshState({
      ...withPipeline(PIPELINE_31),
      diarizationDefaultGeneration: DIARIZATION_DEFAULT_GENERATION
    })

    initSettings()

    expect(storeState.activeModels.diarizationPipeline).toBe(PIPELINE_31)
  })

  it('Neuinstallation bzw. community-1: Pipeline bleibt, nur die Generation wird gesetzt', () => {
    freshState(withPipeline(COMMUNITY_1))

    initSettings()

    expect(storeState.activeModels.diarizationPipeline).toBe(COMMUNITY_1)
    expect(storeState.diarizationDefaultGeneration).toBe(DIARIZATION_DEFAULT_GENERATION)
  })

  it('ist idempotent: ein zweiter Start nach dem Zurückwechseln stellt nicht erneut um', () => {
    freshState(withPipeline(PIPELINE_31))
    initSettings()
    expect(storeState.activeModels.diarizationPipeline).toBe(COMMUNITY_1)
    storeState = {
      ...storeState,
      activeModels: { ...storeState.activeModels, diarizationPipeline: PIPELINE_31 }
    }
    _resetSettingsForTests()

    initSettings()

    expect(storeState.activeModels.diarizationPipeline).toBe(PIPELINE_31)
  })

  it('alte Modell-ID pyannote-community-1 (lud faktisch 3.1) landet auf community-1', () => {
    freshState(withPipeline(PIPELINE_31, 'pyannote-community-1'))

    initSettings()

    expect(storeState.activeModels.diarization).toBe('pyannote-suite')
    expect(storeState.activeModels.diarizationPipeline).toBe(COMMUNITY_1)
    expect(storeState.diarizationDefaultGeneration).toBe(DIARIZATION_DEFAULT_GENERATION)
  })
})
