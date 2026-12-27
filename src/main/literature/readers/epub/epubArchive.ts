import { crc32 } from 'zlib'
import { getFileNameLowLevel, openPromise, validateFileName, type Entry, type ZipFile } from 'yauzl'
import { LiteratureFileError } from '../types'
import { MAX_ARCHIVE_ENTRIES } from './limits'

/**
 * Read access to the ZIP container of an EPUB. Entries are read one at a time
 * through the central directory; nothing is ever written to disk, so an entry
 * name is only a key.
 */
export interface EpubArchive {
  /** By exact name, otherwise ignoring case. */
  find(name: string): Entry | null
  /** The whole entry. Throws `drm` if it is encrypted, `damaged` if it is larger than `max`. */
  read(entry: Entry, max: number): Promise<Buffer>
  /** Idempotent. */
  close(): void
}

const UTF8 = new TextDecoder('utf-8', { fatal: true })

function entryName(entry: Entry): string {
  let name: string
  try {
    name = UTF8.decode(entry.fileNameRaw).replace(/\\/g, '/')
  } catch {
    name = getFileNameLowLevel(
      entry.generalPurposeBitFlag,
      entry.fileNameRaw,
      entry.extraFields,
      false
    )
  }
  return name.normalize('NFC')
}

function openError(error: unknown): LiteratureFileError {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOENT') return new LiteratureFileError('not-found')
  if (code === 'EACCES' || code === 'EPERM') return new LiteratureFileError('not-readable')
  return new LiteratureFileError('damaged')
}

async function readEntry(zip: ZipFile, entry: Entry, max: number): Promise<Buffer> {
  if (entry.isEncrypted()) throw new LiteratureFileError('drm')
  if (entry.uncompressedSize > max) throw new LiteratureFileError('damaged')
  const chunks: Buffer[] = []
  let size = 0
  let checksum = 0
  try {
    const stream = await zip.openReadStreamPromise(entry)
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > max) throw new LiteratureFileError('damaged')
      checksum = crc32(chunk, checksum)
      chunks.push(chunk)
    }
  } catch (error) {
    throw error instanceof LiteratureFileError ? error : new LiteratureFileError('damaged')
  }
  // yauzl checks the size but not the checksum.
  if (size !== entry.uncompressedSize || checksum !== entry.crc32) {
    throw new LiteratureFileError('damaged')
  }
  return Buffer.concat(chunks, size)
}

export async function openArchive(path: string): Promise<EpubArchive> {
  let zip: ZipFile
  try {
    zip = await openPromise(path, {
      autoClose: false,
      lazyEntries: true,
      // A single badly encoded name would otherwise make the whole book unreadable.
      decodeStrings: false,
      validateEntrySizes: true
    })
  } catch (error) {
    throw openError(error)
  }
  zip.on('error', () => {})

  const exact = new Map<string, Entry>()
  const ignoringCase = new Map<string, Entry>()
  try {
    if (zip.entryCount > MAX_ARCHIVE_ENTRIES) throw new LiteratureFileError('damaged')
    for await (const entry of zip.eachEntry()) {
      const name = entryName(entry)
      if (name.endsWith('/') || validateFileName(name) !== null || exact.has(name)) continue
      exact.set(name, entry)
      const lower = name.toLowerCase()
      if (!ignoringCase.has(lower)) ignoringCase.set(lower, entry)
    }
  } catch {
    zip.close()
    throw new LiteratureFileError('damaged')
  }

  let closed = false
  return {
    find: (name) => exact.get(name) ?? ignoringCase.get(name.toLowerCase()) ?? null,
    read: (entry, max) => readEntry(zip, entry, max),
    close() {
      if (closed) return
      closed = true
      zip.close()
    }
  }
}
