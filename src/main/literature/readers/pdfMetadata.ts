import type { PDFDocumentProxy } from 'pdfjs-dist'
import { MAX_LITERATURE_YEAR, MIN_LITERATURE_YEAR } from '../../../shared/literature-config'
import type { LiteratureMetadata } from '../../../shared/types/Literature'
import { metadataValue } from './metadataText'

/** Result of `PDFDocumentProxy.getMetadata()`. */
export type PdfRawMetadata = Partial<Awaited<ReturnType<PDFDocumentProxy['getMetadata']>>>

/** pdfjs lowercases the XMP element names. */
const YEAR_KEYS = ['prism:coverdate', 'prism:publicationdate', 'dc:date']
/** `get()` misses the attribute form. */
const YEAR_ATTRIBUTE = /prism:(?:coverDate|publicationDate)=["'](\d{4})/i

function firstYear(value: unknown): number | null {
  const match = /\d{4}/.exec(Array.isArray(value) ? value.join(' ') : String(value ?? ''))
  if (!match) return null
  const year = Number(match[0])
  return year >= MIN_LITERATURE_YEAR && year <= MAX_LITERATURE_YEAR ? year : null
}

function authors(value: unknown): string | null {
  if (!Array.isArray(value)) return metadataValue(value)
  const names = value.map(metadataValue).filter((name) => name !== null)
  return metadataValue(names.join('; '))
}

/** `CreationDate` is the date of the file, not of the work, and is not used. */
export function pdfMetadata({ info, metadata }: PdfRawMetadata): LiteratureMetadata {
  const dictionary = info as { Title?: unknown; Author?: unknown } | undefined

  let year: number | null = null
  for (const key of YEAR_KEYS) {
    year ??= firstYear(metadata?.get(key))
  }
  const raw: unknown = metadata?.getRaw()
  if (year === null && typeof raw === 'string') {
    year = firstYear(YEAR_ATTRIBUTE.exec(raw)?.[1])
  }

  return {
    title: metadataValue(metadata?.get('dc:title')) ?? metadataValue(dictionary?.Title),
    author: authors(metadata?.get('dc:creator')) ?? metadataValue(dictionary?.Author),
    year
  }
}
