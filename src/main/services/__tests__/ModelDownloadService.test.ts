import { describe, it, expect, vi } from 'vitest'

// ─── Mocks ────────────────────────────────────────────────────────────────────

vi.mock('electron', () => ({
  app: { getPath: vi.fn().mockReturnValue('/tmp/therascript-test') },
  BrowserWindow: { getAllWindows: vi.fn().mockReturnValue([]) }
}))

vi.mock('../../db/connection', () => ({
  getDataDir: () => '/tmp/therascript-test'
}))

const mockSettingsStore = {
  get: vi.fn((key: string) => {
    if (key === 'activeModels') {
      return {
        transcription: 'whisper-large-v3-turbo',
        diarization: 'pyannote-suite',
        diarizationPipeline: 'pyannote/speaker-diarization-3.1',
        ner: 'flair-ner-german-large',
        ocr: 'apple-vision'
      }
    }
    return undefined
  }),
  set: vi.fn()
}
vi.mock('../SettingsService', () => ({
  getSettings: () => mockSettingsStore,
  initSettings: () => mockSettingsStore
}))

const mockMkdirSync = vi.fn()
vi.mock('fs', () => {
  const fsMock = {
    existsSync: vi.fn().mockReturnValue(false),
    mkdirSync: (...a: unknown[]) => mockMkdirSync(...a),
    statSync: vi.fn(),
    unlinkSync: vi.fn(),
    rmSync: vi.fn()
  }
  return { ...fsMock, default: fsMock }
})

const mockDownloadFile = vi.fn()
const mockVerifyFileSha256 = vi.fn()
vi.mock('../DownloadService', () => ({
  downloadFile: (...a: unknown[]) => mockDownloadFile(...a),
  verifyFileSha256: (...a: unknown[]) => mockVerifyFileSha256(...a),
  extractTarGz: vi.fn()
}))

// Import after mocks
import {
  getAsrModels,
  getRequiredModels,
  getModelById,
  getModelsToLoadOnFirstLaunch,
  downloadSingleModel,
  deleteModel,
  setActiveAsrModel
} from '../ModelDownloadService'

describe('ModelDownloadService catalog helpers', () => {
  it('getAsrModels returns all models with group="asr"', () => {
    const asrs = getAsrModels()
    expect(asrs.length).toBeGreaterThanOrEqual(2)
    expect(asrs.every((m) => m.group === 'asr')).toBe(true)
  })

  it('getRequiredModels returns Cohere, pyannote-suite, flair and the search model', () => {
    const required = getRequiredModels()
    expect(required.map((m) => m.id).sort()).toEqual([
      'cohere-transcribe-2',
      'embeddinggemma-2-text',
      'flair-ner-german-large',
      'pyannote-suite'
    ])
  })

  it('getModelById returns definition or null', () => {
    expect(getModelById('whisper-large-v3-turbo')?.group).toBe('asr')
    expect(getModelById('pyannote-suite')?.group).toBe('diarization')
    expect(getModelById('does-not-exist')).toBeNull()
  })

  it('getModelsToLoadOnFirstLaunch returns ASR + required models in pipeline order', () => {
    const loaded = getModelsToLoadOnFirstLaunch('cohere-transcribe-2')
    expect(loaded.map((m) => m.id)).toEqual([
      'cohere-transcribe-2',
      'pyannote-suite',
      'flair-ner-german-large',
      'embeddinggemma-2-text'
    ])
  })

  it('getModelsToLoadOnFirstLaunch loads the default ASR for an unknown or retired id', () => {
    // z. B. nachdem das einzige installierte ASR-Modell ausgemustert wurde —
    // sonst endete der Ersteinrichtungs-Bildschirm ohne Transkriptions-Modell.
    for (const id of ['nonexistent', 'whisper-large-v3-turbo-swiss']) {
      expect(getModelsToLoadOnFirstLaunch(id).map((m) => m.id)).toEqual([
        'cohere-transcribe-2',
        'pyannote-suite',
        'flair-ner-german-large',
        'embeddinggemma-2-text'
      ])
    }
  })

  it('getModelsToLoadOnFirstLaunch loads the default ASR when no ASR slot is set', () => {
    expect(getModelsToLoadOnFirstLaunch(null).map((m) => m.id)).toEqual([
      'cohere-transcribe-2',
      'pyannote-suite',
      'flair-ner-german-large',
      'embeddinggemma-2-text'
    ])
  })
})

describe('downloadSingleModel', () => {
  it('throws when model id is unknown', async () => {
    await expect(downloadSingleModel('does-not-exist')).rejects.toThrow(/unbekanntes Modell/i)
  })

  it('throws when model is required (pyannote-suite)', async () => {
    await expect(downloadSingleModel('pyannote-suite')).rejects.toThrow(/Pflicht-Modell/i)
  })

  it('throws when model is required (flair)', async () => {
    await expect(downloadSingleModel('flair-ner-german-large')).rejects.toThrow(/Pflicht-Modell/i)
  })

  // Issue #84 follow-up — required-group dirs (asr/diarization/ner) are
  // bootstrapped at startup by initDatabase, but optional groups
  // (summarization, …) are not. The first download for an optional group
  // lands in a parent that does not exist yet; the entry point owns the
  // parent. This test pins the contract: mkdirSync(parent) must run before
  // downloadFile() opens the .partial file for write.
  it('creates the target parent directory before invoking downloadFile (optional group)', async () => {
    mockMkdirSync.mockClear()
    mockDownloadFile.mockClear()
    mockDownloadFile.mockResolvedValue({ success: true })
    mockVerifyFileSha256.mockResolvedValue(true)

    await downloadSingleModel('gemma-4-e2b-summarization')

    expect(mockMkdirSync).toHaveBeenCalledWith(expect.stringContaining('/models/summarization'), {
      recursive: true
    })
    // Order: mkdirSync ran before downloadFile.
    const mkdirInvocation = mockMkdirSync.mock.invocationCallOrder[0]
    const downloadInvocation = mockDownloadFile.mock.invocationCallOrder[0]
    expect(mkdirInvocation).toBeLessThan(downloadInvocation)
  })
})

describe('deleteModel', () => {
  it('throws when model id is unknown', async () => {
    await expect(deleteModel('does-not-exist')).rejects.toThrow(/unbekanntes Modell/i)
  })

  it('throws when model is required (flair)', async () => {
    await expect(deleteModel('flair-ner-german-large')).rejects.toThrow(/Pflicht-Modell/i)
  })

  it('throws when model is required (pyannote-suite)', async () => {
    await expect(deleteModel('pyannote-suite')).rejects.toThrow(/Pflicht-Modell/i)
  })

  it('throws when attempting to delete the active asr model', async () => {
    // Mock returns activeModels.transcription = 'whisper-large-v3-turbo'
    await expect(deleteModel('whisper-large-v3-turbo')).rejects.toThrow(/als ASR-Modell aktiv/i)
  })
})

describe('setActiveAsrModel', () => {
  it('throws when model id is unknown', () => {
    expect(() => setActiveAsrModel('nope')).toThrow(/unbekanntes Modell/i)
  })

  it('throws when model is not in asr group (pyannote-suite)', () => {
    expect(() => setActiveAsrModel('pyannote-suite')).toThrow(
      /ist diarization, erwartet wurde asr/i
    )
  })

  it('throws when model is not installed', () => {
    // German is in the catalog but not on disk (existsSync mocked to false)
    expect(() => setActiveAsrModel('whisper-large-v3-turbo-german')).toThrow(/nicht installiert/i)
  })
})
