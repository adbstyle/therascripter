import { readFile } from 'fs/promises'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { TextContent, TextItem } from 'pdfjs-dist/types/src/display/api'
import { abortable } from '../../utils/abortable'
import { openPdfDocument, releasePdfDocument } from '../../utils/pdfjs-loader'
import { TEXT_PAGE_THRESHOLD } from '../../utils/pdf-text-join'
import { pdfMetadata } from './pdfMetadata'
import { readPdfOutline } from './pdfOutline'
import { pageParagraphs } from './pdfPageText'
import { LiteratureFileError, type LiteratureReader, type PartContent } from './types'

/** Longest text a page may have to count as a scan with a stamp. */
const STAMP_PAGE_CHARS = 400
/** Share of the page height at the top and at the bottom where a stamp stands. */
const STAMP_MARGIN = 0.1

async function load(path: string, signal: AbortSignal): Promise<PDFDocumentProxy> {
  let data: Uint8Array
  try {
    const file = await readFile(path, { signal })
    const ownsBuffer = file.byteOffset === 0 && file.byteLength === file.buffer.byteLength
    data = ownsBuffer ? new Uint8Array(file.buffer) : new Uint8Array(file)
  } catch (error) {
    if (signal.aborted) throw error
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') throw new LiteratureFileError('not-found')
    if (code === 'EACCES' || code === 'EPERM') throw new LiteratureFileError('not-readable')
    throw error
  }

  const loading = openPdfDocument(data)
  let doc: PDFDocumentProxy
  try {
    doc = await abortable<PDFDocumentProxy>(loading, signal)
  } catch (error) {
    loading.then(releasePdfDocument, () => {})
    if (signal.aborted) throw error
    const password = (error as Error).name === 'PasswordException'
    throw new LiteratureFileError(password ? 'password' : 'damaged')
  }
  if (doc.numPages === 0) {
    releasePdfDocument(doc)
    throw new LiteratureFileError('no-pages')
  }
  return doc
}

/** Whether every word stands in the upper or lower margin of the page. */
function onlyInMargins(page: PDFPageProxy, items: TextContent['items']): boolean {
  const viewport = page.getViewport({ scale: 1 })
  return items
    .filter((item): item is TextItem => 'str' in item && item.str.trim() !== '')
    .every((item) => {
      const [, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
      return y <= STAMP_MARGIN * viewport.height || y >= (1 - STAMP_MARGIN) * viewport.height
    })
}

async function readPage(
  doc: PDFDocumentProxy,
  ord: number,
  signal: AbortSignal
): Promise<PartContent> {
  const page = await abortable<PDFPageProxy>(doc.getPage(ord + 1), signal)
  try {
    const { items } = await abortable<TextContent>(page.getTextContent(), signal)
    const text = pageParagraphs(items)
    const scan =
      text.length <= TEXT_PAGE_THRESHOLD ||
      (text.length <= STAMP_PAGE_CHARS && onlyInMargins(page, items))
    return { kind: scan ? 'scan' : 'text', text }
  } finally {
    page.cleanup()
  }
}

export const pdfReader: LiteratureReader = {
  format: 'pdf',

  async inspect(path, signal) {
    const doc = await load(path, signal)
    try {
      const raw = await abortable(doc.getMetadata(), signal).catch((error) => {
        if (signal.aborted) throw error
        return {}
      })
      return { metadata: pdfMetadata(raw), partCount: doc.numPages }
    } finally {
      releasePdfDocument(doc)
    }
  },

  async open(path, signal) {
    const doc = await load(path, signal)
    const partCount = doc.numPages
    let closed = false
    return {
      partCount,
      readPart: (ord, partSignal) => readPage(doc, ord, partSignal),
      readToc: (tocSignal) => readPdfOutline(doc, tocSignal),
      close() {
        if (closed) return
        closed = true
        releasePdfDocument(doc)
      }
    }
  }
}
