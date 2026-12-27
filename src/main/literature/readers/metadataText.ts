import { basename, extname } from 'path'
import { MAX_LITERATURE_META_CHARS } from '../../../shared/literature-config'
import { cleanLiteratureText } from '../../../shared/utils/literatureText'

/** Title and author as read from a file. */

const JUNK_VALUES = new Set(['untitled', 'unbenannt', 'unknown', 'anonymous', 'dokument1'])
/** File names that a program wrote into the title. */
const JUNK_PATTERN = /^microsoft word - |\.(pdf|docx?|indd|qxd|tex|dvi)$/i

function oneLine(raw: string): string {
  const text = cleanLiteratureText(raw).replace(/\n/g, ' ')
  return text
    .slice(0, MAX_LITERATURE_META_CHARS)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()
}

/** null = treat as missing. */
export function metadataValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const whole = cleanLiteratureText(raw).replace(/\n/g, ' ')
  if (!whole || JUNK_VALUES.has(whole.toLowerCase()) || JUNK_PATTERN.test(whole)) return null
  return oneLine(whole)
}

/** Title of a work whose file names none. */
export function titleFromFileName(fileName: string): string {
  const stem = basename(fileName, extname(fileName))
  return oneLine(stem.replace(/_/g, ' ')) || 'Ohne Titel'
}
