import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { LiteratureMetadata } from '../../../shared/types/Literature'
import { joinedAuthors, metadataValue, yearValue } from './metadataText'

/** Result of `PDFDocumentProxy.getMetadata()`. */
export type PdfRawMetadata = Partial<Awaited<ReturnType<PDFDocumentProxy['getMetadata']>>>

/** pdfjs lowercases the XMP element names. */
const YEAR_KEYS = ['prism:coverdate', 'prism:publicationdate', 'dc:date']
/** `get()` misses the attribute form. */
const YEAR_ATTRIBUTE = /prism:(?:coverDate|publicationDate)=["'](\d{4})/i

function authors(value: unknown): string | null {
  return Array.isArray(value) ? joinedAuthors(value) : metadataValue(value)
}

/** `CreationDate` is the date of the file, not of the work, and is not used. */
export function pdfMetadata({ info, metadata }: PdfRawMetadata): LiteratureMetadata {
  const dictionary = info as { Title?: unknown; Author?: unknown } | undefined

  let year: number | null = null
  for (const key of YEAR_KEYS) {
    year ??= yearValue(metadata?.get(key))
  }
  const raw: unknown = metadata?.getRaw()
  if (year === null && typeof raw === 'string') {
    year = yearValue(YEAR_ATTRIBUTE.exec(raw)?.[1])
  }

  return {
    title: metadataValue(metadata?.get('dc:title')) ?? metadataValue(dictionary?.Title),
    author: authors(metadata?.get('dc:creator')) ?? metadataValue(dictionary?.Author),
    year
  }
}
