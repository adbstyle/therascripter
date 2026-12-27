// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest'
import { OCR_PAGE_TIMEOUT_MS } from '../../../ml/ocr-limits'
import { setToolHealthService, type ToolHealthService } from '../../../services/ToolHealthService'
import type { SubprocessOptions, SubprocessResult } from '../../../utils/subprocess'
import { ToolBlockedError } from '../../../../shared/tool-blocked'
import { VisionPageRecognizer } from '../VisionPageRecognizer'

const PATH = '/geheim/Mein_Buch.pdf'
const WORDS = 'Vertraulicher Satz'

const layout = JSON.stringify({
  layout: 1,
  width: 1000,
  height: 1400,
  ink: 0.2,
  lines: [{ text: WORDS, quad: [0.1, 0.1, 0.6, 0.1, 0.6, 0.12, 0.1, 0.12], words: [] }]
})

function result(overrides: Partial<SubprocessResult> = {}): SubprocessResult {
  return {
    stdout: layout,
    stderr: `error in ${PATH}`,
    code: 0,
    exitSignal: null,
    timedOut: false,
    aborted: false,
    ...overrides
  }
}

function setup(
  run: (options: SubprocessOptions) => Promise<SubprocessResult> = async () => result(),
  binary: string | null = '/bin/vision-ocr',
  blocked = false
) {
  const spy = vi.fn(run)
  const recognizer = new VisionPageRecognizer({
    binaryPath: () => binary,
    isBlocked: () => blocked,
    run: spy
  })
  return { recognizer, run: spy }
}

const failure = async (promise: Promise<unknown>): Promise<Error & { code?: string }> =>
  promise.then(
    () => {
      throw new Error('resolved')
    },
    (error) => error
  )

describe('VisionPageRecognizer (#285)', () => {
  afterEach(() => setToolHealthService(null))

  it('ist nur mit vorhandenem, nicht blockiertem Programm verfügbar', async () => {
    expect(await setup().recognizer.available()).toBe(true)
    expect(await setup(undefined, null).recognizer.available()).toBe(false)
    expect(await setup(undefined, '/bin/vision-ocr', true).recognizer.available()).toBe(false)
  })

  it('erkennt die Seite ab 1 gezählt, mit niedriger Priorität und Zeitgrenze', async () => {
    const { recognizer, run } = setup()
    const { signal } = new AbortController()
    expect(await recognizer.recognize(PATH, 4, signal)).toEqual({ text: WORDS, blank: false })
    expect(run).toHaveBeenCalledWith({
      bin: '/bin/vision-ocr',
      args: ['--pdf', PATH, '--page', '5', '--layout'],
      nice: 10,
      timeoutMs: OCR_PAGE_TIMEOUT_MS,
      killGraceMs: 1000,
      signal
    })
  })

  it.each([
    ['Zeitüberschreitung', async () => result({ timedOut: true, code: null }), 'ocr-timeout'],
    ['Exit-Code', async () => result({ code: 1 }), 'ocr-failed'],
    ['unlesbare Ausgabe', async () => result({ stdout: WORDS }), 'ocr-output'],
    [
      'gescheiterten Start',
      async () => Promise.reject(new Error(`spawn ${PATH} ENOENT`)),
      'ocr-failed'
    ]
  ])('meldet %s nur mit einem Code', async (_name, run, code) => {
    const error = await failure(
      setup(run).recognizer.recognize(PATH, 0, new AbortController().signal)
    )
    expect(error.code).toBe(code)
    expect(`${error.message} ${error.stack}`).not.toMatch(/Mein_Buch|Vertraulich/)
  })

  it('wirft nach einem Abbruch, ohne ihn als Fehler der Seite zu melden', async () => {
    const controller = new AbortController()
    const { recognizer } = setup(async () => {
      controller.abort()
      return result({ aborted: true, code: null })
    })
    const error = await failure(recognizer.recognize(PATH, 0, controller.signal))
    expect(error.name).toBe('AbortError')
  })

  it('meldet ein von macOS blockiertes Programm', async () => {
    setToolHealthService({ recheck: async () => 'blocked' } as unknown as ToolHealthService)
    const { recognizer } = setup(async () => result({ code: null, exitSignal: 'SIGKILL' }))
    const error = await failure(recognizer.recognize(PATH, 0, new AbortController().signal))
    expect(error).toBeInstanceOf(ToolBlockedError)
    expect((error as ToolBlockedError).repaired).toBe(false)
  })
})
