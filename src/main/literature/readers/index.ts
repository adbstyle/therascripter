import type { LiteratureFormat } from '../../../shared/types/Literature'
import { pdfReader } from './pdfReader'
import type { LiteratureReader } from './types'

/** null = the format cannot be read yet. */
export function getReader(format: LiteratureFormat): LiteratureReader | null {
  switch (format) {
    case 'pdf':
      return pdfReader
    case 'epub':
      return null
    default: {
      const unknown: never = format
      throw new Error(`Unknown format: ${String(unknown)}`)
    }
  }
}
