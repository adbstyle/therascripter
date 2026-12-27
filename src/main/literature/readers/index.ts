import type { LiteratureFormat } from '../../../shared/types/Literature'
import { epubReader } from './epub/epubReader'
import { pdfReader } from './pdfReader'
import type { LiteratureReader } from './types'

export function getReader(format: LiteratureFormat): LiteratureReader {
  switch (format) {
    case 'pdf':
      return pdfReader
    case 'epub':
      return epubReader
    default: {
      const unknown: never = format
      throw new Error(`Unknown format: ${String(unknown)}`)
    }
  }
}
