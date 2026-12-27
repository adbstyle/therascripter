import { basename, extname, join } from 'path'
import { getDataDir } from '../db/connection'
import type { LiteratureFormat } from '../../shared/types/Literature'

/**
 * Files of the Fachliteratur: `literature/<workId>/<file name>` holds the copy
 * of a work, `literature/.import/<uuid>/` an import in progress. The path is
 * never stored, it follows from the id and the file name. Nothing here belongs
 * to `SESSION_FILE_DIRS`.
 */

export const LITERATURE_DIR = 'literature'
export const LITERATURE_STAGING_DIR = '.import'

const MAX_STEM_CHARS = 120
const MAX_NAME_BYTES = 240

export function getLiteratureDir(): string {
  return join(getDataDir(), LITERATURE_DIR)
}

export function literatureFilePath(
  work: { id: string; fileName: string },
  literatureDir: string = getLiteratureDir()
): string {
  return join(literatureDir, work.id, work.fileName)
}

/**
 * Name of the stored copy. It stays recognisable because Preview and Books show
 * it as the window title.
 */
export function safeLiteratureFileName(original: string, format: LiteratureFormat): string {
  const extension = `.${format}`
  const name = basename(original)
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Surrogate}/\\:]/gu, '')
  const suffix = extname(name).toLowerCase()
  const bare = suffix === '.pdf' || suffix === '.epub' ? name.slice(0, -suffix.length) : name
  let stem = ''
  let chars = 0
  let bytes = extension.length
  for (const char of bare.replace(/^[.\s]+/, '')) {
    chars += char.length
    bytes += Buffer.byteLength(char)
    if (chars > MAX_STEM_CHARS || bytes > MAX_NAME_BYTES) break
    stem += char
  }
  return `${stem.trim() || 'Dokument'}${extension}`
}
