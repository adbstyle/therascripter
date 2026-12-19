/**
 * Opt-in: das echte crispasr mit dem echten Modell. Läuft nur mit
 *   THERASCRIPT_CRISPASR_MODEL=<cohere-transcribe-2 GGUF, absolut>
 * und dem gebauten Bundle unter resources/crispasr (scripts/setup-crispasr.sh).
 * Optional THERASCRIPT_CRISPASR_SPEECH_WAV=<Sprachaufnahme, 48 kHz mono 16-bit>
 * für einen Lauf mit Sprache über den 16-kHz-Stitch. In `npm test` und der CI
 * immer übersprungen.
 *
 * Sperrt das in Phase 0 (V5) gemessene Verhalten, auf das sich CrispAsrEngine
 * verlässt: Exit-Codes, Stille ohne Fehler, Lebenszeichen, keine Reste.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const h = vi.hoisted(() => ({ dataDir: '' }))

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))
vi.mock('../../db/connection', () => ({ getDataDir: () => h.dataDir }))
vi.mock('../../services/ToolHealthService', () => ({ throwIfToolBlocked: async () => undefined }))

import { CrispAsrEngine } from '../asr/CrispAsrEngine'
import { createWavHeader } from '../../services/AudioFileService'
import { computeStitchMap, stitchPcmSegments } from '../../services/AudioStitchService'

const MODEL = process.env.THERASCRIPT_CRISPASR_MODEL ?? ''
const SPEECH = process.env.THERASCRIPT_CRISPASR_SPEECH_WAV ?? ''
const engine = new CrispAsrEngine()
const enabled = MODEL !== '' && existsSync(MODEL) && existsSync(engine.binaryPath())

function wav16k(path: string, samples: Int16Array): void {
  const pcm = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  writeFileSync(path, Buffer.concat([createWavHeader(pcm.length, 16000), pcm]))
}

describe.skipIf(!enabled)('crispasr (echtes Programm, opt-in)', () => {
  let dir: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'crispasr-it-'))
    h.dataDir = join(dir, 'data')
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const run = (wavPath: string, modelPath = MODEL, onProgress = vi.fn()) =>
    engine.transcribe({
      modelPath,
      wavPath,
      timeoutMs: 600_000,
      durationSec: 60,
      onProgress
    })

  it('60 s Stille: keine Wörter, kein Fehler, keine JSON-Reste', async () => {
    const wav = join(dir, 'silence.wav')
    wav16k(wav, new Int16Array(60 * 16000))
    await expect(run(wav)).resolves.toEqual([])
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toEqual([])
  }, 120_000)

  it('Rauschen: leeres Transkript, kein Fehler', async () => {
    const wav = join(dir, 'noise.wav')
    const s = new Int16Array(20 * 16000)
    let seed = 7
    for (let i = 0; i < s.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      s[i] = Math.round((seed / 0x7fffffff - 0.5) * 16000)
    }
    wav16k(wav, s)
    await expect(run(wav)).resolves.toEqual([])
  }, 120_000)

  it('leere WAV (Exit 20): verständliche Meldung', async () => {
    const wav = join(dir, 'empty.wav')
    wav16k(wav, new Int16Array(0))
    await expect(run(wav)).rejects.toThrow(/Audiodatei nicht lesen/)
  }, 120_000)

  it('Modell fehlt (Exit 10) und Modell kaputt (Exit 13): Hinweis auf neuen Download', async () => {
    const wav = join(dir, 'short.wav')
    wav16k(wav, new Int16Array(16000))
    await expect(run(wav, join(dir, 'fehlt.gguf'))).rejects.toThrow(
      /Modell fehlt oder ist beschädigt/
    )
    const broken = join(dir, 'broken.gguf')
    writeFileSync(broken, Buffer.alloc(1024 * 1024))
    await expect(run(wav, broken)).rejects.toThrow(/Modell fehlt oder ist beschädigt/)
  }, 120_000)

  it.skipIf(SPEECH === '' || !existsSync(SPEECH))(
    'Sprache über den 16-kHz-Stitch: Wörter mit steigenden Zeiten und Fortschritt',
    async () => {
      const durationSec = (statSync(SPEECH).size - 44) / (48000 * 2)
      const map = computeStitchMap([{ label: 'A', start: 0, end: durationSec }], 0, durationSec)
      const stitched = join(dir, 'speech16.wav')
      await stitchPcmSegments(SPEECH, map, stitched, undefined, 16000)
      const onProgress = vi.fn()
      const words = await engine.transcribe({
        modelPath: MODEL,
        wavPath: stitched,
        timeoutMs: 1_800_000,
        durationSec: map.stitchedDurationSec,
        onProgress
      })
      expect(words.length).toBeGreaterThan(10)
      for (let i = 1; i < words.length; i++) {
        expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].start)
      }
      expect(words.at(-1)!.end).toBeLessThanOrEqual(map.stitchedDurationSec + 0.5)
      expect(onProgress).toHaveBeenLastCalledWith(1)
      expect(onProgress.mock.calls.length).toBeGreaterThan(1)
    },
    1_800_000
  )
})
