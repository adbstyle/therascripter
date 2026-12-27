import { randomUUID } from 'crypto'
import { constants } from 'fs'
import { chmod, copyFile, mkdir, open, rename, rm, stat } from 'fs/promises'
import { basename, join } from 'path'
import {
  LITERATURE_IMPORT_REASONS,
  MAX_LITERATURE_FILE_BYTES,
  PDF_XREF_CHECK_BYTES
} from '../../shared/literature-config'
import type {
  LiteratureFormat,
  LiteratureImportReasonCode,
  LiteratureImportResult
} from '../../shared/types/Literature'
import type { LiteratureRepository } from '../db/repositories/LiteratureRepository'
import { LITERATURE_STAGING_DIR, safeLiteratureFileName } from './literatureFiles'
import { titleFromFileName } from './readers/metadataText'
import { hasUsableXref } from './readers/pdfXref'
import { LiteratureFileError, type LiteratureReader } from './readers/types'

export interface LiteratureImportDeps {
  repository: Pick<LiteratureRepository, 'create'>
  literatureDir: string
  getReader(format: LiteratureFormat): LiteratureReader | null
  /** A work was added. */
  changed(): void
  /** There is a new build to process. */
  wake(): void
  maxFileBytes?: number
  /** PDFs above this size need a usable cross-reference table. */
  xrefCheckBytes?: number
  copyFile?: typeof copyFile
}

/** Importers with a call in flight or waiting, for the WorkGuard. */
const busy = new Set<LiteratureImport>()

export function isLiteratureImportRunning(): boolean {
  return busy.size > 0
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException)?.code ?? (error as Error)?.name ?? 'unknown'
}

function fileSystemReason(error: unknown): LiteratureImportReasonCode {
  switch (errorCode(error)) {
    case 'ENOENT':
      return 'not-found'
    case 'EACCES':
    case 'EPERM':
      return 'not-readable'
    case 'ENOSPC':
    case 'EDQUOT':
      return 'no-space'
    default:
      return 'copy-failed'
  }
}

/** By content, not by extension. */
async function detectFormat(path: string): Promise<LiteratureFormat | null> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(1024)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const head = buffer.toString('latin1', 0, bytesRead)
    if (head.startsWith('PK\x03\x04')) return 'epub'
    return head.includes('%PDF-') ? 'pdf' : null
  } finally {
    await file.close()
  }
}

/**
 * Takes files into the library: each one is copied into the staging directory,
 * the copy is checked, moved to the directory of the work and only then entered
 * in the database. A file that fails leaves nothing behind and does not stop
 * the others. Calls run one after another.
 */
export class LiteratureImport {
  private tail: Promise<unknown> = Promise.resolve()
  private calls = 0
  private abort = new AbortController()

  constructor(private deps: LiteratureImportDeps) {}

  isRunning(): boolean {
    return this.calls > 0
  }

  import(filePaths: string[]): Promise<LiteratureImportResult> {
    const { signal } = this.abort
    this.calls++
    busy.add(this)
    const run = this.tail
      .then(() => this.importAll(filePaths, signal))
      .finally(() => {
        this.calls--
        if (this.calls === 0) busy.delete(this)
      })
    this.tail = run.catch(() => {})
    return run
  }

  /**
   * Aborts the running and the waiting calls and resolves once their files are
   * gone. Later calls import again.
   */
  async stop(): Promise<void> {
    this.abort.abort()
    this.abort = new AbortController()
    await this.tail
  }

  private async importAll(
    filePaths: string[],
    signal: AbortSignal
  ): Promise<LiteratureImportResult> {
    const result: LiteratureImportResult = { imported: [], failed: [] }
    for (const path of filePaths) {
      const fileName = basename(path)
      try {
        signal.throwIfAborted()
        result.imported.push(await this.importFile(path, signal))
        this.deps.changed()
        this.deps.wake()
      } catch (error) {
        let code: LiteratureImportReasonCode = 'copy-failed'
        if (!signal.aborted) {
          code = error instanceof LiteratureFileError ? error.code : fileSystemReason(error)
          console.warn(`[LiteratureImport] File not imported (${code}, ${errorCode(error)})`)
        }
        result.failed.push({ fileName, reason: LITERATURE_IMPORT_REASONS[code] })
      }
    }
    return result
  }

  private async importFile(
    path: string,
    signal: AbortSignal
  ): Promise<{ id: string; title: string }> {
    const maxBytes = this.deps.maxFileBytes ?? MAX_LITERATURE_FILE_BYTES
    const info = await stat(path)
    if (info.isDirectory() && /\.epub$/i.test(path)) throw new LiteratureFileError('epub-folder')
    if (!info.isFile()) throw new LiteratureFileError('wrong-format')
    if (info.size === 0) throw new LiteratureFileError('empty')
    if (info.size > maxBytes) throw new LiteratureFileError('too-large')

    const format = await detectFormat(path)
    const reader = format && this.deps.getReader(format)
    if (!format || !reader) throw new LiteratureFileError('wrong-format')

    const id = randomUUID()
    const stored = safeLiteratureFileName(path, format)
    const staging = join(this.deps.literatureDir, LITERATURE_STAGING_DIR, id)
    const target = join(this.deps.literatureDir, id)
    try {
      await mkdir(staging, { recursive: true, mode: 0o700 })
      const copy = join(staging, stored)
      await (this.deps.copyFile ?? copyFile)(path, copy, constants.COPYFILE_FICLONE)
      // Read-only, because Preview would save annotations straight into the copy.
      await chmod(copy, 0o400)
      signal.throwIfAborted()

      const xrefCheckBytes = this.deps.xrefCheckBytes ?? PDF_XREF_CHECK_BYTES
      if (format === 'pdf' && info.size > xrefCheckBytes && !(await hasUsableXref(copy))) {
        throw new LiteratureFileError('damaged')
      }
      // The copy is checked, not the source: what was checked is what is stored.
      const { metadata } = await reader.inspect(copy, signal).catch((error) => {
        if (signal.aborted || error instanceof LiteratureFileError) throw error
        throw new LiteratureFileError('damaged')
      })
      signal.throwIfAborted()

      const title = metadata.title ?? titleFromFileName(basename(path))
      await rename(staging, target)
      try {
        this.deps.repository.create({
          id,
          format,
          fileName: stored,
          title,
          author: metadata.author ?? '',
          year: metadata.year
        })
      } catch (error) {
        await rm(target, { recursive: true, force: true })
        throw error
      }
      return { id, title }
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }
}
