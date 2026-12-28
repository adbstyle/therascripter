import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))
import { initDatabase, getDatabase, getDataDir, closeDatabase } from '../../db/connection'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { onLiteratureDeleted, onLiteratureMetaChanged } from '../../services/ChangeEvents'
import { LiteratureService } from '../LiteratureService'
import { literatureFilePath } from '../literatureFiles'

// Rare letter sequences, so that a match can only come from the work
const TITLE = 'Zyqxuvbktitel'
const AUTHOR = 'Wqxzopfjautor'
const TEXT = 'Qxzajvyktext '.repeat(800)

describe('LiteratureService (#278)', () => {
  let dbPath: string
  let literatureDir: string
  let repository: LiteratureRepository
  let service: LiteratureService
  const processor = {
    stateOf: vi.fn(() => ({ state: 'ready' as const })),
    abortWork: vi.fn(),
    wake: vi.fn()
  }
  const openPath = vi.fn<(path: string) => Promise<string>>()
  let rmFails = false

  function add(id: string, states: Array<'done' | 'empty' | 'failed'> = ['done']): string {
    repository.create({
      id,
      format: 'pdf',
      fileName: 'Mein_Buch.pdf',
      title: TITLE,
      author: AUTHOR,
      year: 1987
    })
    repository.startBuild(id, 1, states.length, 'text')
    for (const state of states) {
      const part = repository.claimNextPart(id, 1, ['text'])!
      repository.finishPart(part, { state, text: state === 'done' ? TEXT : '' })
    }
    repository.publish(id)
    const path = literatureFilePath({ id, fileName: 'Mein_Buch.pdf' }, literatureDir)
    mkdirSync(join(literatureDir, id), { recursive: true })
    writeFileSync(path, 'pdf')
    chmodSync(path, 0o400)
    return path
  }

  function filesContaining(needles: string[]): string[] {
    const found: string[] = []
    for (const file of [dbPath, `${dbPath}-wal`]) {
      if (!existsSync(file)) continue
      const bytes = readFileSync(file)
      for (const needle of needles) {
        if (bytes.includes(Buffer.from(needle, 'utf-8'))) found.push(`${file}: ${needle}`)
      }
    }
    return found
  }

  const rows = (table: string): number =>
    getDatabase().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'literature-service-'))
    dbPath = join(home.path, 'therascript.db')
    initDatabase(dbPath)
    literatureDir = join(getDataDir(), 'literature')
    repository = new LiteratureRepository(getDatabase())
    service = new LiteratureService(getDatabase(), {
      literatureDir,
      processor,
      openPath,
      removeDir: (path) => {
        if (rmFails) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        rmSync(path, { recursive: true, force: true })
      }
    })
    vi.clearAllMocks()
    openPath.mockResolvedValue('')
  })

  afterEach(() => {
    rmFails = false
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  it('tells whether a work is in the search yet', () => {
    add('w1')
    const state = (): string | undefined => service.get('w1')?.search
    expect(state()).toBe('pending')
    getDatabase()
      .prepare("INSERT INTO literature_index (work_id, gen, section_count) VALUES ('w1', 1, 1)")
      .run()
    // Without a search model vectors are not expected
    expect(state()).toBe('ready')
  })

  it('removes files and rows, and nothing of title, author or text stays in the database', () => {
    add('w1')
    const needles = [TITLE, AUTHOR, 'Qxzajvyktext']
    expect(filesContaining(needles).length).toBeGreaterThan(0)
    const deleted: string[] = []
    const off = onLiteratureDeleted((ids) => deleted.push(...ids))

    expect(service.delete('w1')).toEqual({ ok: true })
    off()

    expect(deleted).toEqual(['w1'])
    expect(processor.abortWork).toHaveBeenCalledWith('w1')
    expect(existsSync(join(literatureDir, 'w1'))).toBe(false)
    expect(rows('literature_works')).toBe(0)
    expect(rows('literature_parts')).toBe(0)
    expect(filesContaining(needles)).toEqual([])
    expect(service.delete('w1')).toEqual({ ok: false, reason: 'not-found' })
  })

  it('hides a work whose files cannot be removed and completes the removal at the next start', () => {
    add('w1')
    rmFails = true
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(service.delete('w1')).toEqual({ ok: true })
    expect(service.list()).toEqual([])
    expect(service.text('w1')).toBeNull()
    expect(rows('literature_works')).toBe(1)
    expect(service.finishPendingDeletions()).toBe(0)

    rmFails = false
    expect(service.finishPendingDeletions()).toBe(1)
    expect(existsSync(join(literatureDir, 'w1'))).toBe(false)
    expect(rows('literature_works')).toBe(0)
  })

  it('lists and reads the published text, marking parts without text', () => {
    add('w1', ['done', 'empty', 'failed'])

    expect(service.list()).toEqual([service.get('w1')])
    expect(service.get('w1')).toMatchObject({
      title: TITLE,
      readability: 'partial',
      textGen: 1,
      partCount: 3,
      processing: { state: 'ready' },
      dossiers: [],
      entries: []
    })
    expect(service.get('w1')).not.toHaveProperty('fileName')
    expect(service.text('w1')!.parts.map((part) => part.missing)).toEqual([false, true, true])
    expect(service.get('nope')).toBeNull()
  })

  it('says whether the published text has a table of contents (#303)', () => {
    add('w1')
    expect(service.get('w1')!.hasToc).toBe(false)
    repository.fillToc('w1', 1, [{ level: 1, title: 'Eins', part: 0, para: 0 }])
    expect(service.list()[0].hasToc).toBe(true)
    expect(service.text('w1')!.toc).toHaveLength(1)
  })

  it('trims edits and takes the file name for an empty title', () => {
    add('w1')
    const changed: string[] = []
    const off = onLiteratureMetaChanged((id) => changed.push(id))

    const result = service.update('w1', { title: '  ', author: ' Neu ', year: null })
    off()

    expect(result).toMatchObject({
      ok: true,
      item: { title: 'Mein Buch', author: 'Neu', year: null }
    })
    expect(changed).toEqual(['w1'])
    expect(service.update('nope', { author: 'x' })).toEqual({ ok: false, reason: 'not-found' })
  })

  it('opens the original, also of a work without text, and reports why it cannot', async () => {
    const path = add('w1', ['empty'])

    expect(await service.openOriginal('w1')).toEqual({ ok: true })
    expect(openPath).toHaveBeenCalledWith(path)

    openPath.mockResolvedValue(`No application for ${path}`)
    expect(await service.openOriginal('w1')).toEqual({ ok: false, reason: 'no-app' })

    rmSync(path, { force: true })
    expect(await service.openOriginal('w1')).toEqual({ ok: false, reason: 'file-missing' })
    expect(await service.openOriginal('nope')).toEqual({ ok: false, reason: 'not-found' })
  })

  it('recognises a PDF anew, keeping metadata, links and the published text', () => {
    add('w1')
    getDatabase()
      .prepare(
        "INSERT INTO sessions (id, type, title, status, created_at) VALUES ('s1', 'audio', 't', 'review', '2026-01-01')"
      )
      .run()
    getDatabase()
      .prepare(
        "INSERT INTO literature_sessions (work_id, session_id, linked_at) VALUES ('w1', 's1', '2026-01-01')"
      )
      .run()

    expect(service.restartOcr('w1')).toEqual({ ok: true })

    expect(processor.abortWork).toHaveBeenCalledWith('w1')
    expect(processor.wake).toHaveBeenCalled()
    expect(repository.get('w1')).toMatchObject({
      title: TITLE,
      author: AUTHOR,
      year: 1987,
      textGen: 1,
      buildGen: 2,
      buildMode: 'ocr'
    })
    expect(service.text('w1')!.parts.map((part) => part.text)).toEqual([TEXT])
    expect(rows('literature_sessions')).toBe(1)

    // Once more while it runs: the new build replaces the old one
    expect(service.restartOcr('w1')).toEqual({ ok: true })
    expect(repository.get('w1')!.buildGen).toBe(3)
  })

  it('recognises only a PDF that exists', () => {
    add('w1')
    getDatabase().prepare("UPDATE literature_works SET format = 'epub'").run()
    expect(service.restartOcr('w1')).toEqual({ ok: false, reason: 'not-pdf' })
    expect(repository.get('w1')!.buildGen).toBeNull()
    expect(service.restartOcr('nope')).toEqual({ ok: false, reason: 'not-found' })
    expect(processor.abortWork).not.toHaveBeenCalled()
  })

  it('retries only what failed and leaves a running build alone', () => {
    add('ok')
    add('partly', ['done', 'failed'])

    expect(service.retry('ok')).toEqual({ ok: true })
    expect(repository.get('ok')!.buildGen).toBeNull()

    expect(service.retry('partly')).toEqual({ ok: true })
    expect(repository.get('partly')!.buildGen).toBe(2)
    expect(service.retry('partly')).toEqual({ ok: true })
    expect(repository.get('partly')!.buildGen).toBe(2)
    expect(processor.wake).toHaveBeenCalledTimes(1)
  })
})
