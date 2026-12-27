import { LiteratureFileError } from '../types'
import { openArchive, type EpubArchive } from './epubArchive'
import { isExhausted, readContent, textBudget } from './epubContent'
import { readContainer, readPackage, type EpubPackage } from './epubPackage'
import { isProtected, looksLikeMarkup, unreadableContent } from './epubProtection'
import { decodeText } from './epubXml'
import { MAX_DOCUMENT_BYTES, MAX_META_BYTES, MAX_SPINE_BYTES } from './limits'

/** Opening an EPUB and checking it before it is accepted. */

export interface EpubBook {
  archive: EpubArchive
  package: EpubPackage
  /** The caller closes the book. */
  close(): void
}

async function readStructure(archive: EpubArchive, signal: AbortSignal): Promise<EpubPackage> {
  const container = archive.find('META-INF/container.xml')
  if (!container) throw new LiteratureFileError('wrong-format')
  if (await isProtected(archive, signal)) throw new LiteratureFileError('drm')

  const containerXml = decodeText(await archive.read(container, MAX_META_BYTES))
  const packagePath = await readContainer(containerXml, signal)
  const packageEntry = packagePath === null ? null : archive.find(packagePath)
  if (packagePath === null || !packageEntry) throw new LiteratureFileError('damaged')
  const packageXml = decodeText(await archive.read(packageEntry, MAX_DOCUMENT_BYTES))
  const book = await readPackage(packageXml, packagePath, signal)

  // Documents missing in the archive are accepted as long as one is there.
  const entries = book.spine.map((path) => archive.find(path)).filter((entry) => entry !== null)
  const size = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0)
  if (entries.length === 0 || size > MAX_SPINE_BYTES) throw new LiteratureFileError('damaged')
  return book
}

/** Throws `LiteratureFileError`. */
export async function openBook(path: string, signal: AbortSignal): Promise<EpubBook> {
  signal.throwIfAborted()
  const archive = await openArchive(path)
  try {
    const book = await readStructure(archive, signal)
    return { archive, package: book, close: () => archive.close() }
  } catch (error) {
    archive.close()
    throw error
  }
}

/**
 * Reads every document once, so that a broken file or one with too much text is
 * reported when it is added and not later. Throws `LiteratureFileError`.
 */
export async function checkDocuments(book: EpubBook, signal: AbortSignal): Promise<void> {
  let markup = false
  const budget = textBudget()
  for (const path of book.package.spine) {
    signal.throwIfAborted()
    const entry = book.archive.find(path)
    if (!entry) continue
    const data = await book.archive.read(entry, MAX_DOCUMENT_BYTES)
    if (!looksLikeMarkup(data)) continue
    markup = true
    try {
      await readContent(decodeText(data), signal, budget)
    } catch (error) {
      // A single broken document is a missing part later, not a refused book
      if (signal.aborted || isExhausted(budget)) throw error
    }
  }
  if (!markup) throw unreadableContent(book.archive)
}
