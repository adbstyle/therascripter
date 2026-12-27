import type { LiteratureTocEntry } from '../../../../shared/types/Literature'
import { LiteratureFileError, type LiteratureReader, type PartContent } from '../types'
import { checkDocuments, openBook, type EpubBook } from './epubBook'
import { readContent, type EpubContent } from './epubContent'
import { epubMetadata } from './epubPackage'
import { readNav, readNcx, resolveToc, type EpubTocLink } from './epubToc'
import { decodeText } from './epubXml'
import { MAX_DOCUMENT_BYTES } from './limits'

/** EPUB 2 and 3 (#286). A part is one document of the reading order. */

async function readText(book: EpubBook, path: string): Promise<string> {
  const entry = book.archive.find(path)
  if (!entry) throw new LiteratureFileError('damaged')
  return decodeText(await book.archive.read(entry, MAX_DOCUMENT_BYTES))
}

async function readDocument(
  book: EpubBook,
  ord: number,
  signal: AbortSignal
): Promise<EpubContent> {
  const xhtml = await readText(book, book.package.spine[ord])
  signal.throwIfAborted()
  return readContent(xhtml, signal)
}

/** null for a document that cannot be read; an abort is passed on. */
async function readableDocument(
  book: EpubBook,
  ord: number,
  signal: AbortSignal
): Promise<EpubContent | null> {
  try {
    return await readDocument(book, ord, signal)
  } catch (error) {
    if (signal.aborted) throw error
    return null
  }
}

/** The first document with text, -1 if the book has none. */
async function firstTextPart(book: EpubBook, signal: AbortSignal): Promise<number> {
  for (let ord = 0; ord < book.package.spine.length; ord++) {
    const content = await readableDocument(book, ord, signal)
    if (content && content.blocks.length > 0) return ord
  }
  return -1
}

async function tocLinks(book: EpubBook, signal: AbortSignal): Promise<EpubTocLink[]> {
  const { navPath, ncxPath } = book.package
  const sources = [
    { path: navPath, read: readNav },
    { path: ncxPath, read: readNcx }
  ]
  for (const { path, read } of sources) {
    if (path === null) continue
    try {
      const links = await read(await readText(book, path), path, signal)
      if (links.length > 0) return links
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  return []
}

async function readToc(book: EpubBook, signal: AbortSignal): Promise<LiteratureTocEntry[]> {
  signal.throwIfAborted()
  return resolveToc(
    await tocLinks(book, signal),
    book.package.spine,
    (part) => readableDocument(book, part, signal),
    signal
  )
}

export const epubReader: LiteratureReader = {
  format: 'epub',

  async inspect(path, signal) {
    const book = await openBook(path, signal)
    try {
      await checkDocuments(book, signal)
      return { metadata: epubMetadata(book.package), partCount: book.package.spine.length }
    } finally {
      book.close()
    }
  },

  async open(path, signal) {
    const book = await openBook(path, signal)
    let firstText: number | null = null

    async function readPart(ord: number, partSignal: AbortSignal): Promise<PartContent> {
      partSignal.throwIfAborted()
      const { blocks, hasImage } = await readDocument(book, ord, partSignal)
      if (blocks.length > 0) return { kind: 'text', text: blocks.join('\n') }
      if (!hasImage) return { kind: 'blank' }
      // Cover and title page are pictures in most books and are not missing text.
      firstText ??= await firstTextPart(book, partSignal)
      return ord < firstText ? { kind: 'blank' } : { kind: 'image' }
    }

    return {
      partCount: book.package.spine.length,
      readPart,
      readToc: (tocSignal) => readToc(book, tocSignal),
      close: () => book.close()
    }
  }
}
