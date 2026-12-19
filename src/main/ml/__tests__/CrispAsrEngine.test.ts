import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'fs'
import { cpus, tmpdir } from 'os'
import { join } from 'path'
import type { SubprocessOptions, SubprocessResult } from '../../utils/subprocess'

const h = vi.hoisted(() => ({
  dataDir: '',
  run: vi.fn(),
  blocked: vi.fn(async () => undefined)
}))

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app' } }))
vi.mock('../../db/connection', () => ({ getDataDir: () => h.dataDir }))
vi.mock('../../utils/subprocess', () => ({ runSubprocess: h.run }))
vi.mock('../../services/ToolHealthService', () => ({ throwIfToolBlocked: h.blocked }))

import { CrispAsrEngine, BENCH_LINE } from '../asr/CrispAsrEngine'
import { buildCrispAsrArgs } from '../asr/crispasr-args'

const ok = (over: Partial<SubprocessResult> = {}): SubprocessResult => ({
  stdout: '',
  stderr: '',
  code: 0,
  exitSignal: null,
  timedOut: false,
  aborted: false,
  ...over
})

function jsonFor(text: string, words: { text: string; from: number; to: number }[]): string {
  return JSON.stringify({
    crispasr: { backend: 'cohere_v2', model: '/m.gguf', language: 'de' },
    transcription: [
      {
        offsets: { from: 0, to: 60_000 },
        text,
        words: words.map((w) => ({ text: w.text, offsets: { from: w.from, to: w.to } }))
      }
    ]
  })
}

describe('buildCrispAsrArgs', () => {
  const args = buildCrispAsrArgs('/m/c.gguf', '/t/a.wav', '/t/a.crispasr', 8)

  it('legt den Aufruf fest (Snapshot)', () => {
    expect(args).toEqual([
      '-m',
      '/m/c.gguf',
      '--backend',
      'cohere_v2',
      '-f',
      '/t/a.wav',
      '-l',
      'de',
      '--transcript-mode',
      'verbatim',
      '--require-word-timestamps',
      '-ojf',
      '-of',
      '/t/a.crispasr',
      '-t',
      '8',
      '-np'
    ])
  })

  it('enthält nie eine Option, die einen Download auslösen kann', () => {
    expect(args).not.toContain('auto')
    for (const forbidden of ['--hf-repo', '--auto-download', '-am', '--punc-model']) {
      expect(args).not.toContain(forbidden)
    }
  })

  it('verlangt absolute Pfade (kein «auto» als Modell)', () => {
    expect(() => buildCrispAsrArgs('auto', '/a.wav', '/a', 4)).toThrow(/Modell-Pfad/)
    expect(() => buildCrispAsrArgs('/m.gguf', 'a.wav', '/a', 4)).toThrow(/Audio-Pfad/)
    expect(() => buildCrispAsrArgs('/m.gguf', '/a.wav', 'a', 4)).toThrow(/Ausgabe-Pfad/)
  })
})

describe('BENCH_LINE', () => {
  it('erkennt nur die Stück-Zeile, nicht «bench kstep»', () => {
    expect(
      BENCH_LINE.exec(
        'cohere_v2: bench 34.40 s audio: mel 28 ms, encoder 562 ms, decode 348 ms (160 tokens, 2.2 ms/token), timestamps 34 ms'
      )?.[1]
    ).toBe('34.40')
    expect(BENCH_LINE.test('cohere_v2: bench kstep K=4: 22 blocks, 172 steps from blocks')).toBe(
      false
    )
  })
})

describe('CrispAsrEngine.transcribe', () => {
  let dir: string
  let wavPath: string
  let jsonPath: string
  const liveness = { heartbeat: vi.fn(), setStallThresholdMs: vi.fn() }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crispasr-engine-'))
    h.dataDir = join(dir, 'data')
    wavPath = join(dir, 'stitched-1.wav')
    jsonPath = join(dir, 'stitched-1.crispasr.json')
    h.run.mockReset()
    h.blocked.mockReset()
    h.blocked.mockResolvedValue(undefined)
    liveness.heartbeat.mockReset()
    liveness.setStallThresholdMs.mockReset()
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const request = (over: Record<string, unknown> = {}) => ({
    modelPath: '/m/cohere.gguf',
    wavPath,
    timeoutMs: 600_000,
    durationSec: 60,
    onProgress: vi.fn(),
    liveness,
    ...over
  })

  it('liest die Wörter, meldet Fortschritt aus BENCH-Zeilen und löscht die JSON', async () => {
    h.run.mockImplementation(async (opts: SubprocessOptions) => {
      opts.onStderrLine?.('ggml_metal_init: picking default device: Apple M1')
      opts.onStderrLine?.('cohere_v2: bench 30.00 s audio: mel 1 ms')
      opts.onStderrLine?.('cohere_v2: bench kstep K=4: 22 blocks')
      opts.onStderrLine?.('cohere_v2: bench 30.00 s audio: mel 1 ms')
      writeFileSync(
        jsonPath,
        jsonFor('Guten Tag', [
          { text: 'Guten', from: 0, to: 300 },
          { text: 'Tag', from: 300, to: 700 }
        ])
      )
      return ok()
    })
    const req = request()
    const words = await new CrispAsrEngine().transcribe(req)

    expect(words).toEqual([
      { text: 'Guten', start: 0, end: 0.3 },
      { text: 'Tag', start: 0.3, end: 0.7 }
    ])
    expect(existsSync(jsonPath)).toBe(false)
    expect(req.onProgress).toHaveBeenNthCalledWith(1, 0.5)
    expect(req.onProgress).toHaveBeenNthCalledWith(2, 0.99)
    expect(req.onProgress).toHaveBeenLastCalledWith(1)
    expect(liveness.heartbeat).toHaveBeenCalledTimes(4)
    // Load-Phase: Schwelle über dem Timeout, ab erstem Lebenszeichen 180 s
    expect(liveness.setStallThresholdMs.mock.calls).toEqual([[660_000], [180_000]])
  })

  it('ruft crispasr mit stdout verworfen, Metal-Cache, BENCH und den Argumenten auf', async () => {
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, jsonFor('', []))
      return ok()
    })
    await new CrispAsrEngine().transcribe(request())
    const opts = h.run.mock.calls[0][0] as SubprocessOptions
    expect(opts.bin).toBe('/app/resources/crispasr/bin/crispasr')
    expect(opts.stdout).toBe('ignore')
    expect(opts.timeoutMs).toBe(600_000)
    const threads = Math.min(8, Math.max(1, cpus().length))
    expect(opts.args).toEqual(
      buildCrispAsrArgs('/m/cohere.gguf', wavPath, join(dir, 'stitched-1.crispasr'), threads)
    )
    expect(opts.env?.CRISPASR_COHERE_V2_BENCH).toBe('1')
    expect(opts.env?.GGML_METAL_PIPELINE_CACHE).toBe(
      join(h.dataDir, 'cache', 'ggml-metal', 'unknown')
    )
    expect(existsSync(opts.env!.GGML_METAL_PIPELINE_CACHE!)).toBe(true)
  })

  it('Stille (leerer Text) ergibt keine Wörter und keinen Fehler', async () => {
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, jsonFor('', []))
      return ok()
    })
    await expect(new CrispAsrEngine().transcribe(request())).resolves.toEqual([])
  })

  it('Exit 0 ohne JSON ist ein Fehler (z. B. Ausgabepfad nicht schreibbar)', async () => {
    h.run.mockResolvedValue(ok())
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(
      /kein Ergebnis geschrieben/
    )
  })

  it('Exit 0 mit leerem transcription[] ist ein Fehler (nicht unterstützte Sprache)', async () => {
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, JSON.stringify({ transcription: [] }))
      return ok()
    })
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(
      /kein Ergebnis geliefert/
    )
    expect(existsSync(jsonPath)).toBe(false)
  })

  it('«compute failed» auf stderr ist auch bei Exit 0 ein Fehler, und die JSON wird gelöscht', async () => {
    h.run.mockImplementation(async (opts: SubprocessOptions) => {
      opts.onStderrLine?.('cohere_v2: compute failed')
      writeFileSync(jsonPath, jsonFor('x', [{ text: 'x', from: 0, to: 10 }]))
      return ok()
    })
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(/Rechenfehler/)
    expect(existsSync(jsonPath)).toBe(false)
  })

  it.each([
    [10, /Modell fehlt oder ist beschädigt/],
    [13, /Modell fehlt oder ist beschädigt/],
    [20, /Audiodatei nicht lesen/],
    [2, /Audiodatei nicht lesen/],
    [1, /Exit-Code 1/]
  ])('Exit %i ergibt eine verständliche Meldung ohne stderr', async (code, message) => {
    h.run.mockResolvedValue(ok({ code, stderr: 'Geheimer Text aus stderr' }))
    const err = (await new CrispAsrEngine().transcribe(request()).catch((e: unknown) => e)) as Error
    expect(err.message).toMatch(message)
    expect(err.message).not.toContain('Geheimer')
  })

  it('räumt Metal-Caches früherer crispasr-Versionen weg', async () => {
    const old = join(h.dataDir, 'cache', 'ggml-metal', 'abc123def456')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'x.bin'), 'x')
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, jsonFor('Hallo', [{ text: 'Hallo', from: 0, to: 300 }]))
      return ok()
    })
    await new CrispAsrEngine().transcribe(request())
    expect(readdirSync(join(h.dataDir, 'cache', 'ggml-metal'))).toEqual(['unknown'])
  })

  it('anderes Signal als SIGKILL ist ein Absturz, kein Speichermangel', async () => {
    h.run.mockResolvedValue(ok({ code: null, exitSignal: 'SIGABRT' }))
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(
      'Die Spracherkennung ist abgestürzt (SIGABRT).'
    )
  })

  it('Signal ohne Blockade gilt als Speichermangel', async () => {
    h.run.mockResolvedValue(ok({ code: null, exitSignal: 'SIGKILL' }))
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(/Arbeitsspeicher/)
    expect(h.blocked).toHaveBeenCalledWith(
      'asr',
      expect.objectContaining({ exitSignal: 'SIGKILL' })
    )
  })

  it('eine bestätigte Blockade durch macOS geht vor', async () => {
    h.blocked.mockRejectedValue(new Error('macOS hat ein Werkzeug von Therascript blockiert'))
    h.run.mockResolvedValue(ok({ code: null, exitSignal: 'SIGKILL' }))
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(/blockiert/)
  })

  it('Timeout und Abbruch haben eigene Meldungen und hinterlassen keine JSON', async () => {
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, '{}')
      return ok({ code: null, exitSignal: 'SIGTERM', timedOut: true })
    })
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(/Timeout nach 600s/)
    expect(readdirSync(dir).filter((f) => f.endsWith('.json'))).toEqual([])

    h.run.mockResolvedValue(ok({ code: null, exitSignal: 'SIGTERM', aborted: true }))
    await expect(new CrispAsrEngine().transcribe(request())).rejects.toThrow(/reagiert nicht mehr/)
  })

  it('kaputte JSON ist ein Fehler ohne Inhalt', async () => {
    h.run.mockImplementation(async () => {
      writeFileSync(jsonPath, '{"transcription": [ {"text": "Patientin sagt')
      return ok()
    })
    const err = (await new CrispAsrEngine().transcribe(request()).catch((e: unknown) => e)) as Error
    expect(err.message).toMatch(/nicht gelesen werden/)
    expect(err.message).not.toContain('Patientin')
  })
})
