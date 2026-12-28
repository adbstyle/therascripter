// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const work = vi.hoisted(() => ({ queue: null as { hasWork(): boolean } | null }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp', isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../ipc/recording-handlers', () => ({ getActiveSessionId: () => null }))
vi.mock('../../services/TaskQueueService', async (original) => ({
  ...(await original<typeof import('../../services/TaskQueueService')>()),
  getTaskQueue: () => work.queue
}))
vi.mock('../../services/ModelDownloadService', () => ({ isModelDownloadRunning: () => false }))

import { applyTestSchema } from '../../db/__tests__/test-utils'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { TaskQueueService } from '../../services/TaskQueueService'
import { currentWork } from '../../services/WorkGuard'
import { ToolBlockedError } from '../../../shared/tool-blocked'
import type { LiteratureProgress, LiteratureTocEntry } from '../../../shared/types/Literature'
import { LiteratureProcessor, type LiteratureProcessorDeps } from '../LiteratureProcessor'
import { VisionPageRecognizer } from '../ocr/VisionPageRecognizer'
import { pdfReader } from '../readers/pdfReader'
import {
  LiteratureFileError,
  LiteratureStepError,
  type LiteratureReader,
  type PartContent,
  type PartRecognizer
} from '../readers/types'
import { makePdf } from './pdfFixtures'

const text = (value: string): PartContent => ({ kind: 'text', text: value })
const scan = (value = ''): PartContent => ({ kind: 'scan', text: value })

/** A step that waits for the test; rejects when its signal fires. */
function gate<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => (release = resolve))
  const wait = (signal: AbortSignal): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      promise.then(resolve)
    })
  return { wait, release }
}

type Page = PartContent | ((signal: AbortSignal) => Promise<PartContent>)

describe('LiteratureProcessor', () => {
  let db: Database.Database
  let repo: LiteratureRepository
  let dir: string
  let files: Map<string, Page[]>
  let log: string[]
  let open: Set<string>
  let progress: LiteratureProgress[]
  let published: string[]
  let recording: boolean
  let busy: boolean
  let processors: LiteratureProcessor[]
  let toc: () => Promise<LiteratureTocEntry[]>
  let openError: Error | null

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    repo = new LiteratureRepository(db)
    dir = mkdtempSync(join(tmpdir(), 'literature-processor-'))
    files = new Map()
    log = []
    open = new Set()
    progress = []
    published = []
    recording = false
    busy = false
    processors = []
    toc = async () => []
    openError = null
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    await Promise.all(processors.map((processor) => processor.stop()))
    db.close()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function add(
    id: string,
    pages: Page[],
    at = '2026-01-01T00:00:00Z',
    format: 'pdf' | 'epub' = 'pdf'
  ): void {
    mkdirSync(join(dir, id), { recursive: true })
    writeFileSync(join(dir, id, `${id}.pdf`), 'x')
    files.set(id, pages)
    repo.create(
      { id, format, fileName: `${id}.pdf`, title: id, author: 'A', year: 2000 },
      new Date(at)
    )
  }

  const reader: LiteratureReader = {
    format: 'pdf',
    inspect: async () => {
      throw new Error('not used')
    },
    async open(path) {
      if (openError) throw openError
      const id = [...files.keys()].find((key) => path.endsWith(`${key}.pdf`))!
      open.add(id)
      log.push(`open ${id}`)
      return {
        partCount: files.get(id)!.length,
        async readPart(ord, signal) {
          log.push(`read ${id} ${ord}`)
          const page = files.get(id)![ord]
          return typeof page === 'function' ? page(signal) : page
        },
        readToc: () => toc(),
        close: () => void open.delete(id)
      }
    }
  }

  function recognizer(
    recognize: (id: string, ord: number, signal: AbortSignal) => Promise<string> = async (
      id,
      ord
    ) => `Erkannter Text der Seite ${ord} von ${id}.`,
    available = async () => true
  ): PartRecognizer {
    return {
      available,
      async recognize(path, ord, signal) {
        const id = [...files.keys()].find((key) => path.endsWith(`${key}.pdf`))!
        log.push(`ocr ${id} ${ord}`)
        expect(open.size).toBe(0)
        return { text: await recognize(id, ord, signal), blank: false }
      }
    }
  }

  function start(deps: Partial<LiteratureProcessorDeps> = {}): LiteratureProcessor {
    const processor = new LiteratureProcessor({
      repository: repo,
      literatureDir: dir,
      getReader: () => reader,
      recognizer: null,
      isRecording: () => recording,
      hasActiveWork: () => busy,
      isVectorPhaseRunning: () => false,
      ready: Promise.resolve(),
      onProgress: (p) => progress.push(p),
      onChanged: () => {},
      onTextChanged: (id) => published.push(id),
      totalMemBytes: 16 * 1024 ** 3,
      ...deps
    })
    processors.push(processor)
    processor.start()
    return processor
  }

  // Das Lesen eines echten PDF dauert auf dem CI-Rechner länger als die übliche Sekunde
  const done = (id: string): Promise<void> =>
    vi.waitFor(() => expect(repo.get(id)!.buildGen).toBeNull(), { timeout: 10_000 })
  const logged = (entry: string): Promise<void> => vi.waitFor(() => expect(log).toContain(entry))
  const texts = (id: string): string[] =>
    repo.partsOf(id, repo.get(id)!.textGen).map((part) => part.text)
  const states = (id: string): string[] =>
    repo.partsOf(id, repo.get(id)!.textGen).map((part) => part.state)
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

  it('liest alle Teile, meldet den Fortschritt und veröffentlicht', async () => {
    add('w1', [text('Erste Seite'), text('Zweite  Seite')])
    const processor = start()
    await done('w1')
    expect(texts('w1')).toEqual(['Erste Seite', 'Zweite Seite'])
    expect(published).toEqual(['w1'])
    expect(progress.at(-1)).toEqual({ workId: 'w1', phase: 'text', done: 2, total: 2 })
    expect(processor.stateOf(repo.get('w1')!)).toEqual({ state: 'ready' })
    expect(open.size).toBe(0)
  })

  it('liest ein echtes PDF mit dem PDF-Leser', async () => {
    const line = 'Ein Satz, der lang genug ist, damit die Seite als Text gilt und nicht als Scan.'
    add('w1', [])
    writeFileSync(join(dir, 'w1', 'w1.pdf'), makePdf([[{ text: line, y: 500 }]]))
    start({ getReader: () => pdfReader })
    await done('w1')
    expect(texts('w1')).toEqual([line])
  })

  it.each([
    ['Text', text('Hallo'), 'done', 'Hallo'],
    ['nur Leerraum', text('  '), 'blank', ''],
    ['nur Bilder', { kind: 'image' } as PartContent, 'empty', ''],
    ['leer', { kind: 'blank' } as PartContent, 'blank', ''],
    ['Scan ohne Erkennung', scan('Stempel'), 'empty', 'Stempel']
  ])('speichert %s', async (_name, content, state, stored) => {
    add('w1', [content])
    start()
    await done('w1')
    expect(states('w1')).toEqual([state])
    expect(texts('w1')).toEqual([stored])
  })

  it.each([
    ['den längeren erkannten Text', 'Stempel', 'Die erkannte Seite', false, 'done'],
    ['den längeren Text der Textebene', 'Stempel auf der Seite', 'kurz', false, 'done'],
    ['eine leere Seite', '', '', true, 'blank'],
    ['eine Seite ohne erkannten Text', '', '', false, 'empty']
  ])('behält nach der Erkennung %s', async (_name, kept, found, blank, state) => {
    add('w1', [scan(kept)])
    start({
      recognizer: {
        available: async () => true,
        recognize: async () => ({ text: found, blank })
      }
    })
    await done('w1')
    expect(states('w1')).toEqual([state])
    expect(texts('w1')).toEqual([found.length > kept.length ? found : kept])
  })

  it('erkennt in einem gemischten PDF nur die Seiten ohne Textebene', async () => {
    add('w1', [text('Text'), scan(), text('Mehr Text')])
    start({ recognizer: recognizer() })
    await done('w1')
    expect(log.filter((entry) => entry.startsWith('ocr'))).toEqual(['ocr w1 1'])
    expect(log.indexOf('read w1 2')).toBeLessThan(log.indexOf('ocr w1 1'))
    expect(states('w1')).toEqual(['done', 'done', 'done'])
  })

  it('wartet mit dem nächsten Schritt, bis die Warteschlange frei ist', async () => {
    const first = gate<PartContent>()
    add('w1', [(signal) => first.wait(signal), text('zwei')])
    const processor = start()
    await logged('read w1 0')
    busy = true
    let waited = false
    const hook = processor.waitForStep().then(() => (waited = true))
    await settle()
    expect(waited).toBe(false)
    first.release(text('eins'))
    await hook
    await settle()
    expect(log).not.toContain('read w1 1')
    expect(processor.stateOf(repo.get('w1')!)).toEqual({
      state: 'waiting',
      waitingFor: 'processing',
      done: 1,
      total: 2
    })
    busy = false
    processor.wake()
    await done('w1')
  })

  it('beginnt während einer Aufnahme keinen Schritt', async () => {
    recording = true
    add('w1', [text('eins')])
    const processor = start()
    await settle()
    expect(log).toEqual([])
    expect(processor.stateOf(repo.get('w1')!)).toEqual({
      state: 'waiting',
      waitingFor: 'recording',
      done: 0,
      total: 0
    })
    recording = false
    processor.wake()
    await done('w1')
  })

  it('wiederholt nach einem Neustart keine fertige Seite', async () => {
    const second = gate<PartContent>()
    add('w1', [text('eins'), (signal) => second.wait(signal)])
    const processor = start()
    await logged('read w1 1')
    await processor.stop()
    expect(repo.partsOf('w1', 1).map((p) => [p.state, p.attempts])).toEqual([
      ['done', 1],
      ['pending', 0]
    ])
    expect(open.size).toBe(0)
    log.length = 0
    files.set('w1', [text('eins'), text('zwei')])
    start()
    await done('w1')
    expect(log).toEqual(['open w1', 'read w1 1'])
  })

  it('setzt die Erkennung nach einem Neustart fort', async () => {
    const second = gate<string>()
    add('w1', [scan(), scan()])
    const processor = start({
      recognizer: recognizer(async (_id, ord, signal) =>
        ord === 0 ? 'Seite eins' : second.wait(signal)
      )
    })
    await logged('ocr w1 1')
    await processor.stop()
    log.length = 0
    start({ recognizer: recognizer() })
    await done('w1')
    expect(log).toEqual(['ocr w1 1'])
  })

  it('versucht eine fehlerhafte Seite zweimal und fährt dann fort', async () => {
    add('w1', [
      async () => {
        throw new Error('geheimer Inhalt')
      },
      text('zwei')
    ])
    start()
    await done('w1')
    expect(states('w1')).toEqual(['failed', 'done'])
    expect(log.filter((entry) => entry === 'read w1 0')).toHaveLength(2)
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('geheim')
  })

  it('gibt eine Seite auf, die die App zweimal mitgerissen hat', async () => {
    add('w1', [text('eins'), text('zwei')])
    repo.startBuild('w1', 1, 2, 'text')
    db.prepare('UPDATE literature_parts SET attempts = 2 WHERE ord = 0').run()
    start()
    await done('w1')
    expect(states('w1')).toEqual(['failed', 'done'])
    expect(log).not.toContain('read w1 0')
  })

  it('gibt eine Datei auf, die sich wiederholt nicht öffnen lässt', async () => {
    add('w1', [text('eins')])
    openError = new Error('boom')
    start()
    await done('w1')
    expect(repo.get('w1')!.buildError).toBe('crashed')
  })

  it.each([
    [new LiteratureFileError('damaged'), 'damaged'],
    [new LiteratureFileError('not-found'), 'file-missing']
  ])('meldet einen Fehler beim Öffnen', async (error, code) => {
    add('w1', [text('eins')])
    openError = error
    const processor = start()
    await done('w1')
    expect(processor.stateOf(repo.get('w1')!)).toEqual({ state: 'failed', reason: code })
  })

  it('meldet eine fehlende Originaldatei', async () => {
    add('w1', [text('eins')])
    rmSync(join(dir, 'w1'), { recursive: true })
    start()
    await done('w1')
    expect(repo.get('w1')!.buildError).toBe('file-missing')
  })

  it('schreibt nichts, wenn das Werk während eines Schritts gelöscht wird', async () => {
    const first = gate<PartContent>()
    add('w1', [(signal) => first.wait(signal)])
    add('w2', [text('anderes')], '2026-01-02T00:00:00Z')
    const processor = start()
    await logged('read w1 0')
    repo.markDeleting('w1')
    processor.abortWork('w1')
    first.release(text('zu spät'))
    await done('w2')
    expect(db.prepare("SELECT text FROM literature_parts WHERE work_id = 'w1'").all()).toEqual([
      { text: '' }
    ])
    expect(open.size).toBe(0)
    expect(published).toEqual(['w2'])
  })

  it('verwirft das späte Ergebnis nach «Erneut versuchen»', async () => {
    const late = gate<PartContent>()
    let calls = 0
    add('w1', [async () => (++calls === 1 ? late.wait(new AbortController().signal) : text('neu'))])
    start()
    await logged('read w1 0')
    repo.queueRetry('w1')
    late.release(text('alt'))
    await done('w1')
    expect(texts('w1')).toEqual(['neu'])
  })

  it('liest einen neuen Artikel zwischen zwei Seiten eines Scans', async () => {
    const first = gate<string>()
    add('book', [scan(), scan()])
    const processor = start({
      recognizer: recognizer(async (_id, ord, signal) =>
        ord === 0 ? first.wait(signal) : 'Seite zwei'
      )
    })
    await logged('ocr book 0')
    add('article', [text('Artikel')], '2026-01-02T00:00:00Z')
    processor.wake()
    first.release('Seite eins')
    await done('book')
    expect(log.indexOf('read article 0')).toBeLessThan(log.indexOf('ocr book 1'))
  })

  it('erkennt im Modus ocr alle Seiten neu und behält bis dahin den alten Text', async () => {
    add('w1', [text('Falscher Text'), text('Noch falscher')])
    const processor = start({ recognizer: recognizer() })
    await done('w1')
    log.length = 0
    recording = true
    repo.queueBuild('w1', 'ocr')
    processor.wake()
    await settle()
    expect(texts('w1')).toEqual(['Falscher Text', 'Noch falscher'])
    recording = false
    processor.wake()
    await done('w1')
    expect(log).toEqual(['ocr w1 0', 'ocr w1 1'])
    expect(texts('w1')[0]).toBe('Erkannter Text der Seite 0 von w1.')
    expect(repo.get('w1')).toMatchObject({ title: 'w1', author: 'A', year: 2000, buildMode: 'ocr' })
  })

  it('behält den alten Text, wenn die neue Erkennung nichts findet', async () => {
    add('w1', [text('Alter Text')])
    const processor = start({ recognizer: recognizer(async () => '') })
    await done('w1')
    repo.queueBuild('w1', 'ocr')
    processor.wake()
    await done('w1')
    expect(texts('w1')).toEqual(['Alter Text'])
    expect(repo.get('w1')!.buildError).toBe('no-text')
  })

  it('erkennt bei «Erneut versuchen» nur die fehlgeschlagenen Seiten', async () => {
    add('w1', [text('x'), text('y')])
    let broken = true
    const processor = start({
      recognizer: recognizer(async (_id, ord) => {
        if (ord === 1 && broken) throw new LiteratureStepError('ocr-failed')
        return `Seite ${ord}`
      })
    })
    await done('w1')
    repo.queueBuild('w1', 'ocr')
    processor.wake()
    await done('w1')
    expect(states('w1')).toEqual(['done', 'failed'])
    broken = false
    log.length = 0
    repo.queueRetry('w1')
    processor.wake()
    await done('w1')
    expect(log).toEqual(['ocr w1 1'])
    expect(repo.get('w1')!.buildMode).toBe('ocr')
  })

  it('schliesst «Erneut versuchen» nach einer gescheiterten neuen Erkennung ab', async () => {
    let broken = true
    add('w1', [
      text('gut'),
      async () => {
        if (broken) throw new Error('kaputt')
        return text('wieder da')
      }
    ])
    const processor = start({ recognizer: recognizer(async () => '') })
    await done('w1')
    expect(states('w1')).toEqual(['done', 'failed'])
    repo.queueBuild('w1', 'ocr')
    processor.wake()
    await done('w1')
    expect(repo.get('w1')!.buildError).toBe('no-text')
    broken = false
    log.length = 0
    const gen = repo.queueRetry('w1')!
    expect(repo.partsOf('w1', gen).map((p) => [p.method, p.state])).toEqual([
      ['text', 'done'],
      ['ocr', 'pending']
    ])
    processor.wake()
    await done('w1')
    expect(log).toEqual(['ocr w1 1'])
  })

  it('öffnet die Datei nicht endlos, wenn im Modus ocr ein Textteil offen ist', async () => {
    add('w1', [text('eins')])
    repo.queueBuild('w1', 'ocr')
    repo.startBuild('w1', 2, 1, 'text')
    start({ recognizer: recognizer() })
    await done('w1')
    expect(log).toEqual(['open w1', 'read w1 0'])
    expect(open.size).toBe(0)
  })

  it('pausiert die Erkennung bei blockiertem Werkzeug, Text läuft weiter', async () => {
    let blocked = false
    add('scan', [scan(), scan()])
    const processor = start({
      recognizer: recognizer(
        async () => {
          blocked = true
          throw new ToolBlockedError('ocr', false)
        },
        async () => !blocked
      )
    })
    await logged('ocr scan 0')
    add('article', [text('Artikel')], '2026-01-02T00:00:00Z')
    processor.wake()
    await done('article')
    await settle()
    expect(processor.stateOf(repo.get('scan')!)).toEqual({
      state: 'waiting',
      waitingFor: 'tool',
      done: 0,
      total: 2
    })
    expect(repo.partsOf('scan', 1).map((p) => [p.state, p.attempts])).toEqual([
      ['pending', 0],
      ['pending', 0]
    ])
  })

  it('wiederholt sofort, wenn die Blockade behoben wurde', async () => {
    let calls = 0
    add('w1', [scan()])
    start({
      recognizer: recognizer(async () => {
        if (++calls === 1) throw new ToolBlockedError('ocr', true)
        return 'Seite'
      })
    })
    await done('w1')
    expect(states('w1')).toEqual(['done'])
    expect(calls).toBe(2)
  })

  it.each([
    [8 * 1024 ** 3, false],
    [16 * 1024 ** 3, true]
  ])('erkennt neben der Vektorphase bei %d Byte Speicher: %s', async (totalMemBytes, runs) => {
    let vectors = true
    add('w1', [scan()])
    const processor = start({
      recognizer: recognizer(),
      totalMemBytes,
      isVectorPhaseRunning: () => vectors
    })
    await settle()
    expect(log.includes('ocr w1 0')).toBe(runs)
    if (!runs) {
      expect(processor.stateOf(repo.get('w1')!)).toMatchObject({
        state: 'waiting',
        waitingFor: 'queue'
      })
      vectors = false
      processor.wake()
    }
    await done('w1')
  })

  it('liest das Inhaltsverzeichnis nach einem Abbruch erneut, solange kein Teil fertig ist', async () => {
    const entry = { level: 1, title: 'Kapitel', part: 0, para: 0 }
    const pending = gate<LiteratureTocEntry[]>()
    toc = () => pending.wait(new AbortController().signal)
    add('w1', [text('eins')])
    const processor = start()
    await logged('open w1')
    const stopped = processor.stop()
    pending.release([])
    await stopped
    toc = async () => [entry]
    start()
    await done('w1')
    expect(repo.tocOf('w1', 1)).toEqual([entry])
  })

  it('verarbeitet ein Werk ohne lesbares Inhaltsverzeichnis', async () => {
    toc = async () => {
      throw new Error('kaputt')
    }
    add('w1', [text('eins')])
    start()
    await done('w1')
    expect(states('w1')).toEqual(['done'])
  })

  it('speichert erkannte Seiten und gibt eine fehlerhafte ohne Text im Log auf', async () => {
    add('w1', [scan(), scan()])
    const run = vi.fn(async ({ args }: { args: string[] }) => ({
      stdout: JSON.stringify({
        layout: 1,
        width: 1000,
        height: 1400,
        ink: 0.2,
        lines: [
          { text: 'Vertraulich', quad: [0.1, 0.1, 0.5, 0.1, 0.5, 0.12, 0.1, 0.12], words: [] }
        ]
      }),
      stderr: args.join(' '),
      code: args.includes('2') ? 1 : 0,
      exitSignal: null,
      timedOut: false,
      aborted: false
    }))
    start({
      recognizer: new VisionPageRecognizer({
        binaryPath: () => '/bin/vision-ocr',
        isBlocked: () => false,
        run
      })
    })
    await done('w1')
    expect(states('w1')).toEqual(['done', 'failed'])
    expect(texts('w1')).toEqual(['Vertraulich', ''])
    expect(run).toHaveBeenCalledTimes(3)
    const logs = vi.mocked(console.warn).mock.calls.flat().join(' ')
    expect(logs).toContain('ocr-failed')
    expect(logs).not.toContain('Vertraulich')
    expect(logs).not.toContain(dir)
  })

  describe('Inhaltsverzeichnis eines PDF (#303)', () => {
    const chapters = [
      { level: 1, title: 'Eins', part: 0, para: 0 },
      { level: 1, title: 'Zwei', part: 1, para: 0 }
    ]
    const left = (id: string): number =>
      db
        .prepare('SELECT toc_attempts_left FROM literature_works WHERE id = ?')
        .pluck()
        .get(id) as number
    const published = (id: string): LiteratureTocEntry[] => repo.tocOf(id, repo.get(id)!.textGen)

    /** A work as an earlier version published it: text, no table of contents. */
    function legacy(id: string, at?: string): void {
      add(id, [text('eins'), text('zwei')], at)
      repo.startBuild(id, 1, 2, 'text')
      for (let ord = 0; ord < 2; ord++) {
        const part = repo.claimNextPart(id, 1, ['text'])!
        repo.finishPart(part, { state: 'done', text: `Seite ${ord}` })
      }
      repo.publish(id, new Date('2026-01-01T00:00:00Z'))
      db.prepare('UPDATE literature_works SET toc_attempts_left = 2 WHERE id = ?').run(id)
    }

    it('entsteht beim Bauen aus den Lesezeichen der Datei', async () => {
      add('w1', [])
      const line = 'Ein Satz, der lang genug ist, damit die Seite als Text gilt und nicht als Scan.'
      writeFileSync(
        join(dir, 'w1', 'w1.pdf'),
        makePdf([[{ text: line, y: 500 }], [{ text: line, y: 500 }]], {
          outline: [
            { title: 'Eins', page: 0 },
            { title: 'Zwei', page: 1 }
          ]
        })
      )
      start({ getReader: () => pdfReader })
      await done('w1')
      expect(published('w1')).toEqual(chapters)
      expect(repo.get('w1')!.hasToc).toBe(1)
    })

    it('entsteht auch bei der Texterkennung eines noch nicht gelesenen PDF', async () => {
      toc = async () => chapters
      add('w1', [scan(), scan()])
      repo.queueBuild('w1', 'ocr')
      start({ recognizer: recognizer() })
      await done('w1')
      expect(published('w1')).toEqual(chapters)
    })

    it('geht bei einem Neustart während des Lesens nicht verloren (nur Erkennung)', async () => {
      const pending = gate<LiteratureTocEntry[]>()
      toc = () => pending.wait(new AbortController().signal)
      add('w1', [scan()])
      repo.queueBuild('w1', 'ocr')
      const processor = start({ recognizer: recognizer() })
      await logged('open w1')
      const stopped = processor.stop()
      pending.release([])
      await stopped
      toc = async () => chapters
      start({ recognizer: recognizer() })
      await done('w1')
      expect(published('w1')).toEqual(chapters)
    })

    it('bleibt bei «Texterkennung neu starten», ohne die Datei zu öffnen', async () => {
      toc = async () => chapters
      add('w1', [text('eins'), text('zwei')])
      const processor = start({ recognizer: recognizer() })
      await done('w1')
      log.length = 0
      repo.queueBuild('w1', 'ocr')
      processor.wake()
      await done('w1')
      expect(log).toEqual(['ocr w1 0', 'ocr w1 1'])
      expect(published('w1')).toEqual(chapters)
    })

    it('wird im Bestand nachgetragen, Text und Stand bleiben', async () => {
      legacy('w1')
      const before = db.prepare('SELECT * FROM literature_works').get() as Record<string, unknown>
      const parts = db.prepare('SELECT * FROM literature_parts').all()
      toc = async () => chapters
      const changed = vi.fn()
      const newTexts: string[] = []
      const processor = start({
        onChanged: changed,
        onTextChanged: (id) => newTexts.push(id)
      })
      await vi.waitFor(() => expect(published('w1')).toEqual(chapters))
      expect(changed).toHaveBeenCalledTimes(1)
      expect(db.prepare('SELECT * FROM literature_works').get()).toEqual({
        ...before,
        toc_attempts_left: 0
      })
      expect(db.prepare('SELECT * FROM literature_parts').all()).toEqual(parts)
      expect(newTexts).toEqual([])
      expect(processor.stateOf(repo.get('w1')!)).toEqual({ state: 'ready' })
      expect(open.size).toBe(0)
    })

    it('versucht es bei einem PDF ohne Lesezeichen nur einmal', async () => {
      legacy('w1')
      const changed = vi.fn()
      const processor = start({ onChanged: changed })
      await vi.waitFor(() => expect(left('w1')).toBe(0))
      processor.wake()
      await settle()
      expect(log).toEqual(['open w1'])
      expect(changed).not.toHaveBeenCalled()
    })

    it.each([
      ['fehlt', () => rmSync(join(dir, 'w1'), { recursive: true })],
      ['ist unlesbar', () => (openError = new LiteratureFileError('damaged'))]
    ])('gibt still auf, wenn die Originaldatei %s', async (_name, breakFile) => {
      legacy('w1')
      breakFile()
      if (!openError) openError = new LiteratureFileError('not-found')
      const changed = vi.fn()
      start({ onChanged: changed })
      await vi.waitFor(() => expect(left('w1')).toBe(0))
      expect(repo.get('w1')).toMatchObject({ buildError: null, textGen: 1 })
      expect(changed).not.toHaveBeenCalled()
    })

    it('gibt nach zwei Abstürzen auf', async () => {
      legacy('w1')
      // Ein Absturz: gezählt, nie zurückgenommen
      expect(repo.claimToc('w1')).toBe(true)
      expect(repo.claimToc('w1')).toBe(true)
      toc = async () => chapters
      start()
      await settle()
      expect(log).toEqual([])
      expect(published('w1')).toEqual([])
    })

    it.each([
      ['einer Aufnahme', () => (recording = true), () => (recording = false)],
      ['einer Verarbeitung', () => (busy = true), () => (busy = false)]
    ])('wartet während %s', async (_name, block, free) => {
      legacy('w1')
      toc = async () => chapters
      block()
      const processor = start()
      await settle()
      expect(log).toEqual([])
      expect(left('w1')).toBe(2)
      free()
      processor.wake()
      await vi.waitFor(() => expect(published('w1')).toEqual(chapters))
    })

    it('kommt erst nach allem, was zu bauen ist', async () => {
      legacy('old')
      add('new', [text('neu')], '2026-02-01T00:00:00Z')
      start()
      await vi.waitFor(() => expect(left('old')).toBe(0))
      expect(log).toEqual(['open new', 'read new 0', 'open old'])
    })

    it('zählt den Versuch nicht, wenn die App währenddessen beendet wird', async () => {
      legacy('w1')
      const pending = gate<LiteratureTocEntry[]>()
      toc = () => pending.wait(new AbortController().signal)
      const processor = start()
      await logged('open w1')
      const stopped = processor.stop()
      pending.release(chapters)
      await stopped
      expect(left('w1')).toBe(2)
      expect(published('w1')).toEqual([])
      expect(open.size).toBe(0)
      toc = async () => chapters
      start()
      await vi.waitFor(() => expect(published('w1')).toEqual(chapters))
    })

    it('schreibt nichts, wenn das Werk währenddessen gelöscht wird', async () => {
      legacy('w1')
      const pending = gate<LiteratureTocEntry[]>()
      toc = () => pending.wait(new AbortController().signal)
      const processor = start()
      await logged('open w1')
      repo.markDeleting('w1')
      processor.abortWork('w1')
      pending.release(chapters)
      await settle()
      expect(db.prepare('SELECT COUNT(*) FROM literature_toc').pluck().get()).toBe(0)
      expect(open.size).toBe(0)
    })

    it('weicht «Texterkennung neu starten» und kommt danach wieder', async () => {
      legacy('w1')
      const pending = gate<LiteratureTocEntry[]>()
      toc = () => pending.wait(new AbortController().signal)
      const processor = start({ recognizer: recognizer() })
      await logged('open w1')
      processor.abortWork('w1')
      repo.queueBuild('w1', 'ocr')
      toc = async () => chapters
      processor.wake()
      pending.release([])
      await vi.waitFor(() => expect(published('w1')).toEqual(chapters))
      expect(repo.get('w1')!.textGen).toBe(2)
      expect(left('w1')).toBe(0)
    })

    it('liest nach einem Versuch ohne Ende die Lesezeichen erst nach dem Text', async () => {
      add('w1', [text('eins')])
      // Der erste Versuch hing: gezählt, nie freigegeben
      expect(repo.claimOpen('w1', 1)).toBe(1)
      const reads: number[] = []
      toc = async () => {
        reads.push(repo.get('w1')!.textGen)
        return chapters
      }
      start()
      await vi.waitFor(() => expect(published('w1')).toEqual(chapters))
      // Nur der Nachtrag liest, als der Text schon veröffentlicht war
      expect(reads).toEqual([1])
      expect(left('w1')).toBe(0)
      expect(texts('w1')).toEqual(['eins'])
    })

    it('behält den Text, wenn auch der Nachtrag nie endet', async () => {
      add('w1', [text('eins')])
      repo.claimOpen('w1', 1)
      const never = gate<LiteratureTocEntry[]>()
      toc = () => never.wait(new AbortController().signal)
      start()
      await done('w1')
      await vi.waitFor(() => expect(left('w1')).toBe(0))
      expect(texts('w1')).toEqual(['eins'])
      never.release([])
    })

    it('liest bei einem EPUB auch im zweiten Versuch beim Bauen', async () => {
      add('w1', [text('eins')], undefined, 'epub')
      repo.claimOpen('w1', 1)
      const reads: number[] = []
      toc = async () => {
        reads.push(repo.get('w1')!.textGen)
        return chapters
      }
      start()
      await done('w1')
      expect(reads).toEqual([0])
      expect(published('w1')).toEqual(chapters)
    })

    it('schreibt nicht in einen inzwischen ersetzten Text', () => {
      legacy('w1')
      repo.queueBuild('w1', 'ocr')
      expect(repo.fillToc('w1', 1, chapters)).toBe(false)
      expect(left('w1')).toBe(2)
    })
  })

  it('zählt nie als Arbeit', async () => {
    const queue = new TaskQueueService(db)
    work.queue = queue
    const first = gate<PartContent>()
    add('w1', [(signal) => first.wait(signal)])
    start({ hasActiveWork: () => queue.hasActiveWork() })
    await logged('read w1 0')
    expect(queue.hasActiveWork()).toBe(false)
    expect(queue.hasWork()).toBe(false)
    expect(currentWork()).toBeNull()
    first.release(text('eins'))
    await done('w1')
  })
})
