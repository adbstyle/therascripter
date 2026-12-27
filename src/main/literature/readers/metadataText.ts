import { basename, extname } from 'path'
import {
  MAX_LITERATURE_META_CHARS,
  MAX_LITERATURE_YEAR,
  MIN_LITERATURE_YEAR
} from '../../../shared/literature-config'
import { cleanLiteratureText } from '../../../shared/utils/literatureText'

/** Title, author and year as read from a file. */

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

/** Several names become one value, separated by semicolons. */
export function joinedAuthors(values: unknown[]): string | null {
  const names = values.map(metadataValue).filter((name) => name !== null)
  return metadataValue(names.join('; '))
}

/** The first four digits, if they are a plausible year. */
export function yearValue(value: unknown): number | null {
  const match = /\d{4}/.exec(Array.isArray(value) ? value.join(' ') : String(value ?? ''))
  if (!match) return null
  const year = Number(match[0])
  return year >= MIN_LITERATURE_YEAR && year <= MAX_LITERATURE_YEAR ? year : null
}

/** Title of a work whose file names none. */
export function titleFromFileName(fileName: string): string {
  const stem = basename(fileName, extname(fileName))
  return oneLine(stem.replace(/_/g, ' ')) || 'Ohne Titel'
}
