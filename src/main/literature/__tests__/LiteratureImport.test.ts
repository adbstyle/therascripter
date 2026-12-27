// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { copyFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import {
  isLiteratureImportRunning,
  LiteratureImport,
  type LiteratureImportDeps
} from '../LiteratureImport'
import { literatureFilePath } from '../literatureFiles'
import { getReader } from '../readers'
import { pdfReader } from '../readers/pdfReader'
import type { LiteratureReader } from '../readers/types'
import { epub } from '../readers/epub/__tests__/epubFixtures'
import { makePdf, type PdfOptions } from './pdfFixtures'

const PDF = (options?: PdfOptions): Buffer =>
  makePdf([[{ text: 'Die Bindungstheorie beschreibt, wie Kinder Nähe suchen.', y: 500 }]], options)

let dir: string
let sources: string
let literatureDir: string
let db: Database.Database
let repository: LiteratureRepository
let changed: ReturnType<typeof vi.fn<() => void>>
let wake: ReturnType<typeof vi.fn<() => void>>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'literature-import-test-'))
  sources = join(dir, 'sources')
  literatureDir = join(dir, 'literature')
  mkdirSync(sources)
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  applyTestSchema(db)
  repository = new LiteratureRepository(db)
  changed = vi.fn()
  wake = vi.fn()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function importer(overrides: Partial<LiteratureImportDeps> = {}): LiteratureImport {
  return new LiteratureImport({
    repository,
    literatureDir,
    getReader,
    changed,
    wake,
    ...overrides
  })
}

function source(name: string, content: Buffer | string): string {
  const path = join(sources, name)
  writeFileSync(path, content)
  return path
}

function staging(): string[] {
  const path = join(literatureDir, '.import')
  return existsSync(path) ? readdirSync(path) : []
}

function workDirectories(): string[] {
  if (!existsSync(literatureDir)) return []
  return readdirSync(literatureDir).filter((name) => name !== '.import')
}

/** A reader whose check only ends when the import is aborted. */
function hangingReader(): { reader: LiteratureReader; reached: Promise<void> } {
  let reach: () => void = () => {}
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  const reader: LiteratureReader = {
    ...pdfReader,
    inspect: (_path, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        reach()
      })
  }
  return { reader, reached }
}

describe('LiteratureImport', () => {
  it('stores a read-only copy and enters the work with its metadata', async () => {
    const path = source('Bowlby.pdf', PDF({ info: { Title: 'Bindung', Author: 'John Bowlby' } }))

    const result = await importer().import([path])

    expect(result.failed).toEqual([])
    expect(result.imported).toEqual([{ id: expect.any(String), title: 'Bindung' }])
    const work = repository.get(result.imported[0].id)!
    expect(work).toMatchObject({
      format: 'pdf',
      fileName: 'Bowlby.pdf',
      author: 'John Bowlby',
      year: null,
      textGen: 0,
      buildGen: 1,
      buildMode: 'auto'
    })
    const copy = literatureFilePath(work, literatureDir)
    expect(readFileSync(copy)).toEqual(readFileSync(path))
    expect(statSync(copy).mode & 0o777).toBe(0o400)
    expect(staging()).toEqual([])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(wake).toHaveBeenCalledTimes(1)
  })

  it('takes the file name as title, follows a link and accepts duplicates', async () => {
    const path = source('Bindung_und_Verlust.dat', PDF())
    const link = join(sources, 'Verweis_eins.pdf')
    symlinkSync(path, link)

    const result = await importer().import([path, link, link])

    expect(result.imported.map((work) => work.title)).toEqual([
      'Bindung und Verlust',
      'Verweis eins',
      'Verweis eins'
    ])
    expect(repository.get(result.imported[0].id)!.fileName).toBe('Bindung_und_Verlust.dat.pdf')
    expect(workDirectories()).toHaveLength(3)
  })

  it('gives a reason per rejected file and takes the others', async () => {
    mkdirSync(join(sources, 'Buch.epub'))
    mkdirSync(join(sources, 'Ordner'))
    const whole = PDF()
    const paths = [
      source('geheim.pdf', PDF({ password: 'x' })),
      source('abgeschnitten.pdf', whole.subarray(0, 40)),
      source('wirr.pdf', '%PDF-1.7\nkein Inhalt'),
      source('leer.pdf', ''),
      source('text.pdf', 'Nur Text'),
      source('gut.pdf', whole),
      join(sources, 'Buch.epub'),
      join(sources, 'Ordner'),
      join(sources, 'fehlt.pdf')
    ]

    const result = await importer().import(paths)

    expect(result.imported.map((work) => work.title)).toEqual(['gut'])
    expect(result.failed).toEqual([
      { fileName: 'geheim.pdf', reason: 'Die Datei ist passwortgeschützt.' },
      { fileName: 'abgeschnitten.pdf', reason: 'Die Datei ist beschädigt oder unvollständig.' },
      { fileName: 'wirr.pdf', reason: 'Die Datei ist beschädigt oder unvollständig.' },
      { fileName: 'leer.pdf', reason: 'Die Datei ist leer.' },
      { fileName: 'text.pdf', reason: expect.stringContaining('nicht unterstützt') },
      { fileName: 'Buch.epub', reason: expect.stringContaining('als Ordner') },
      { fileName: 'Ordner', reason: expect.stringContaining('nicht unterstützt') },
      { fileName: 'fehlt.pdf', reason: 'Die Datei wurde nicht gefunden.' }
    ])
    expect(staging()).toEqual([])
    expect(workDirectories()).toHaveLength(1)
    expect(repository.ids()).toHaveLength(1)
  })

  it('takes an EPUB, recognised by its content', async () => {
    const path = source('Buch.dat', epub({ metadata: '<dc:title>Ein E-Book</dc:title>' }))

    const result = await importer().import([path])

    expect(result.failed).toEqual([])
    const work = repository.get(result.imported[0].id)!
    expect(work).toMatchObject({ format: 'epub', fileName: 'Buch.dat.epub', title: 'Ein E-Book' })
  })

  it('says why a copy-protected EPUB is rejected', async () => {
    const path = source('Geschuetzt.epub', epub({}, [{ name: 'META-INF/sinf.xml' }]))

    const result = await importer().import([path])

    expect(result.failed).toEqual([
      {
        fileName: 'Geschuetzt.epub',
        reason: 'Das E-Book ist kopiergeschützt (DRM) und lässt sich deshalb nicht ablegen.'
      }
    ])
    expect(staging()).toEqual([])
  })

  it('rejects a file above the size limit', async () => {
    const content = PDF()
    const path = source('gross.pdf', content)

    const result = await importer({ maxFileBytes: content.length - 1 }).import([path])

    expect(result.failed[0].reason).toBe('Die Datei ist grösser als 500 MB.')
    expect(workDirectories()).toEqual([])
  })

  it('rejects a large PDF without a usable cross-reference table before pdfjs', async () => {
    const inspect = vi.fn(pdfReader.inspect)
    const whole = PDF().toString('latin1')
    const paths = [
      source('ohne.pdf', Buffer.from(whole.replace('startxref', 'startref'), 'latin1')),
      source('falsch.pdf', Buffer.from(whole.replace(/startxref\n\d+/, 'startxref\n12'), 'latin1')),
      source('gut.pdf', Buffer.from(whole, 'latin1'))
    ]

    const result = await importer({
      xrefCheckBytes: 0,
      getReader: () => ({ ...pdfReader, inspect })
    }).import(paths)

    expect(result.failed.map((file) => file.reason)).toEqual([
      'Die Datei ist beschädigt oder unvollständig.',
      'Die Datei ist beschädigt oder unvollständig.'
    ])
    expect(result.imported.map((work) => work.title)).toEqual(['gut'])
    expect(inspect).toHaveBeenCalledTimes(1)
    expect(staging()).toEqual([])
  })

  it.each([
    ['ENOSPC', 'Auf Ihrem Mac ist zu wenig Speicherplatz frei.'],
    ['EACCES', 'TheraScript darf die Datei nicht lesen.'],
    ['EIO', 'Die Datei konnte nicht kopiert werden.']
  ])('leaves nothing behind when copying fails with %s', async (code, reason) => {
    const paths = [source('eins.pdf', PDF()), source('zwei.pdf', PDF())]
    let calls = 0
    const failing: typeof copyFile = async (from, to, mode) => {
      if (calls++ > 0) return copyFile(from, to, mode)
      writeFileSync(to, 'halb')
      throw Object.assign(new Error(code), { code })
    }

    const result = await importer({ copyFile: failing }).import(paths)

    expect(result.failed).toEqual([{ fileName: 'eins.pdf', reason }])
    expect(result.imported.map((work) => work.title)).toEqual(['zwei'])
    expect(staging()).toEqual([])
    expect(workDirectories()).toHaveLength(1)
  })

  it('removes the directory when the work cannot be entered', async () => {
    const result = await importer({
      repository: {
        create: () => {
          throw new Error('disk I/O error')
        }
      }
    }).import([source('eins.pdf', PDF())])

    expect(result.failed).toHaveLength(1)
    expect(workDirectories()).toEqual([])
    expect(staging()).toEqual([])
    expect(changed).not.toHaveBeenCalled()
  })

  it('leaves no file and no row when stopped in the middle, and imports again later', async () => {
    const { reader, reached } = hangingReader()
    let current = reader
    const service = importer({ getReader: () => current })
    const path = source('eins.pdf', PDF())
    expect(isLiteratureImportRunning()).toBe(false)

    const running = service.import([path, path])
    const waiting = service.import([path])
    expect(service.isRunning()).toBe(true)
    expect(isLiteratureImportRunning()).toBe(true)
    await reached
    await service.stop()

    expect(service.isRunning()).toBe(false)
    expect(isLiteratureImportRunning()).toBe(false)
    for (const result of [await running, await waiting]) {
      expect(result.imported).toEqual([])
    }
    expect((await running).failed).toHaveLength(2)
    expect(staging()).toEqual([])
    expect(workDirectories()).toEqual([])
    expect(repository.ids()).toEqual([])

    current = pdfReader
    expect((await service.import([path])).imported).toHaveLength(1)
  })
})
