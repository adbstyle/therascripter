import { describe, it, expect, beforeAll } from 'vitest'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { ASR_DEFAULT_GENERATION, ASR_DEFAULT_SWITCH } from '../constants/asr-default'
import { MODEL_DEFINITIONS } from '../model-catalog'

// Release-Prüfung, ADR-011 (scripts/release-check/lib/asr-switch.mjs): die
// reinen Teile der Prüfung der einmaligen Umstellung auf Cohere.

const LIB = join(__dirname, '../../../scripts/release-check/lib')

/* eslint-disable @typescript-eslint/no-explicit-any */
let m: any

beforeAll(async () => {
  const url = pathToFileURL(join(LIB, 'asr-switch.mjs')).href
  m = await import(/* @vite-ignore */ url)
})

const SEED = { transcription: 'whisper-large-v3-turbo', generation: null }
const NOTICE = {
  group: 'asr',
  fromModelId: 'whisper-large-v3-turbo',
  toModelId: 'cohere-transcribe-2',
  reason: 'default-changed'
}

describe('Werte wie in der App', () => {
  it('gleichen ASR_DEFAULT_SWITCH und ASR_DEFAULT_GENERATION', () => {
    expect(m.ASR_SWITCH_SOURCES).toEqual([...ASR_DEFAULT_SWITCH.from])
    expect(m.ASR_SWITCH_TARGET).toBe(ASR_DEFAULT_SWITCH.to)
    expect(m.ASR_SWITCH_GENERATION).toBe(ASR_DEFAULT_GENERATION)
    for (const [id, file] of Object.entries(m.ASR_MODEL_FILES)) {
      expect(MODEL_DEFINITIONS.find((d) => d.id === id)?.checkPath).toBe(file)
    }
  })
})

describe('seedAsrSettings', () => {
  const onDisk =
    (...files: string[]) =>
    (file: string): boolean =>
      files.includes(file)
  const TURBO = 'asr/ggml-large-v3-turbo-q5_0.bin'
  const GERMAN = 'asr/ggml-large-v3-turbo-german-q5_0.bin'

  it('behält ein aktives Whisper auf der Platte und entfernt den Zähler, sonst bleibt alles', () => {
    const out = m.seedAsrSettings(
      {
        activeModels: { transcription: 'whisper-large-v3-turbo-german', ner: 'n' },
        asrDefaultGeneration: 1,
        modelsDownloaded: true
      },
      onDisk(GERMAN)
    )
    expect(out).toEqual({
      activeModels: { transcription: 'whisper-large-v3-turbo-german', ner: 'n' },
      modelsDownloaded: true
    })
  })

  it('nimmt sonst das erste Whisper auf der Platte', () => {
    const settings = { activeModels: { transcription: 'cohere-transcribe-2' } }
    expect(m.seedAsrSettings(settings, onDisk(GERMAN)).activeModels.transcription).toBe(
      'whisper-large-v3-turbo-german'
    )
    expect(m.seedAsrSettings(settings, onDisk(TURBO, GERMAN)).activeModels.transcription).toBe(
      'whisper-large-v3-turbo'
    )
  })

  it('ohne Whisper auf der Platte: Fehler statt eines Seeds, der nichts prüft', () => {
    expect(() =>
      m.seedAsrSettings({ activeModels: { transcription: 'whisper-large-v3-turbo' } }, onDisk())
    ).toThrow(/Kein Whisper-Modell/)
  })
})

describe('evaluateAsrSwitch', () => {
  const ok = { seed: SEED, activeId: 'cohere-transcribe-2', events: [NOTICE], generation: 1 }

  it('umgestellt mit genau einem Hinweis: ok', () => {
    expect(m.evaluateAsrSwitch(ok).state).toBe('ok')
  })

  it('noch Whisper, kein Hinweis: warten', () => {
    expect(
      m.evaluateAsrSwitch({ ...ok, activeId: 'whisper-large-v3-turbo', events: [] }).state
    ).toBe('waiting')
  })

  it('zwei Hinweise, falscher Zähler, Hinweis ohne Umstellung: rot', () => {
    expect(m.evaluateAsrSwitch({ ...ok, events: [NOTICE, NOTICE] }).state).toBe('fail')
    expect(m.evaluateAsrSwitch({ ...ok, generation: 0 }).state).toBe('fail')
    expect(m.evaluateAsrSwitch({ ...ok, activeId: 'whisper-large-v3-turbo' }).state).toBe('fail')
    expect(m.evaluateAsrSwitch({ ...ok, events: [{ ...NOTICE, fromModelId: 'x' }] }).state).toBe(
      'fail'
    )
  })

  it('andere Hinweise zählen nicht mit', () => {
    const other = { ...NOTICE, reason: 'model-not-found' }
    expect(m.evaluateAsrSwitch({ ...ok, events: [other, NOTICE] }).state).toBe('ok')
  })

  it('nicht prüfbar: Vorversion hat schon umgestellt, oder kein Ausgangsmodell im Seed', () => {
    expect(m.evaluateAsrSwitch({ ...ok, seed: { ...SEED, generation: 1 } }).state).toBe('skipped')
    expect(
      m.evaluateAsrSwitch({ ...ok, seed: { transcription: 'cohere-transcribe-2' } }).state
    ).toBe('skipped')
    expect(m.evaluateAsrSwitch({ ...ok, seed: undefined }).state).toBe('skipped')
  })
})

describe('evaluateTranscriptModel', () => {
  it('Cohere: kein Fehler; sonst ein Text mit dem gefundenen Modell', () => {
    expect(m.evaluateTranscriptModel({ metadata: { model: 'cohere-transcribe-2' } })).toBeNull()
    expect(m.evaluateTranscriptModel({ metadata: { model: 'whisper-large-v3-turbo' } })).toMatch(
      /whisper-large-v3-turbo/
    )
    expect(m.evaluateTranscriptModel(null)).toMatch(/unbekannt/)
  })
})
