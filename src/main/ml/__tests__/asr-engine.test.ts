import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/app' }
}))

import {
  MODEL_DEFINITIONS,
  RETIRED_MODELS,
  DEFAULT_ASR_RUNTIME
} from '../../../shared/model-catalog'
import { resolveAsrEngine } from '../asr/resolve-engine'
import { WhisperCppEngine, whisperOutputToWords } from '../asr/WhisperCppEngine'
import { CrispAsrEngine } from '../asr/CrispAsrEngine'
import type { AsrRuntime } from '../../../shared/model-catalog'

describe('resolveAsrEngine', () => {
  const asrModels = MODEL_DEFINITIONS.filter((m) => m.group === 'asr')

  it('every ASR catalog entry names its runtime explicitly', () => {
    expect(asrModels.length).toBeGreaterThan(0)
    for (const model of asrModels) {
      expect(model.runtime, model.id).toBeDefined()
    }
  })

  it('only ASR entries carry a runtime', () => {
    for (const model of MODEL_DEFINITIONS.filter((m) => m.group !== 'asr')) {
      expect(model.runtime, model.id).toBeUndefined()
    }
  })

  it('resolves every bundled ASR entry to an engine of its runtime', () => {
    for (const model of asrModels) {
      expect(resolveAsrEngine(model).runtime, model.id).toBe(model.runtime)
    }
  })

  it('gives whisper.cpp models to whisper-cli', () => {
    const engine = resolveAsrEngine({ id: 'whisper-large-v3-turbo', runtime: 'whisper-cpp' })
    expect(engine).toBeInstanceOf(WhisperCppEngine)
    expect(engine.binaryPath()).toBe('/app/resources/whisper/bin/whisper-cli')
  })

  it('falls back to the default runtime for entries without one (unknown or retired id)', () => {
    expect(DEFAULT_ASR_RUNTIME).toBe('whisper-cpp')
    expect(resolveAsrEngine(null).runtime).toBe('whisper-cpp')
    const retiredAsr = RETIRED_MODELS.find((m) => m.group === 'asr')
    expect(retiredAsr).toBeDefined()
    expect(resolveAsrEngine({ id: retiredAsr!.id }).runtime).toBe('whisper-cpp')
  })

  it('gives crispasr models to crispasr, with 16-kHz input and kept filler punctuation', () => {
    const engine = resolveAsrEngine({ id: 'cohere-transcribe-2', runtime: 'crispasr' })
    expect(engine).toBeInstanceOf(CrispAsrEngine)
    expect(engine.binaryPath()).toBe('/app/resources/crispasr/bin/crispasr')
    expect(engine.inputSampleRate).toBe(16000)
    expect(engine.carryFillerPunctuation).toBe(true)
  })

  it('keeps whisper-cli at 48 kHz, its filler filter and its timeout', () => {
    const engine = resolveAsrEngine({ id: 'whisper-large-v3-turbo', runtime: 'whisper-cpp' })
    expect(engine.inputSampleRate).toBe(48000)
    expect(engine.carryFillerPunctuation).toBe(false)
    expect(engine.timeoutMs(10)).toBe(60_000)
    expect(engine.timeoutMs(600)).toBe(2_400_000)
  })

  it('gives crispasr at least 10 min (model load plus cold Metal start)', () => {
    const engine = new CrispAsrEngine()
    expect(engine.timeoutMs(10)).toBe(600_000)
    expect(engine.timeoutMs(3600)).toBe(14_400_000)
  })

  it('throws for a runtime this app does not bundle instead of using whisper-cli', () => {
    expect(() =>
      resolveAsrEngine({ id: 'future-model', runtime: 'future-runtime' as AsrRuntime })
    ).toThrow(/future-model.*future-runtime/)
  })
})

describe('whisperOutputToWords', () => {
  const token = (text: string, from: number, to: number) => ({
    text,
    offsets: { from, to },
    id: 1,
    p: 0.9
  })
  const segment = (tokens: ReturnType<typeof token>[]) => ({
    timestamps: { from: '00:00:00,000', to: '00:00:00,000' },
    offsets: { from: 0, to: 0 },
    text: '',
    tokens
  })

  it('drops control tokens, merges sub-tokens and keeps the order across segments', () => {
    const words = whisperOutputToWords({
      transcription: [
        segment([token('[_BEG_]', 0, 0), token(' Guten', 0, 500), token(' Tag,', 500, 1000)]),
        segment([token(' Kranken', 1000, 1400), token('haus', 1400, 1800), token('[_TT_90]', 0, 0)])
      ]
    })
    expect(words.map((w) => w.text)).toEqual(['Guten', 'Tag,', 'Krankenhaus'])
    expect(words[0]).toMatchObject({ start: 0, end: 0.5 })
    expect(words[2]).toMatchObject({ start: 1, end: 1.8 })
  })

  it('returns no words for an empty transcription', () => {
    expect(whisperOutputToWords({ transcription: [] })).toEqual([])
  })
})
