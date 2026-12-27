import { LiteratureFileError } from '../types'
import type { EpubArchive } from './epubArchive'
import { decodeText, parseXml } from './epubXml'
import { MAX_META_BYTES } from './limits'

/** Recognising copy protection (DRM). */

/** Apple and Readium LCP. */
const LICENCE_FILES = ['META-INF/sinf.xml', 'META-INF/license.lcpl']
const RIGHTS_FILES = ['rights.xml', 'META-INF/rights.xml']
/** These two only disguise embedded fonts; such books are readable and common. */
const FONT_ALGORITHMS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#RC'
])
const SNIFFED_BYTES = 4096
const SNIFFED_CHARS = 1024

/** Whether `encryption.xml` names anything that is encrypted and not just a font. */
async function encryptsContent(xml: string, signal?: AbortSignal): Promise<boolean> {
  let found = false
  let inData = false
  let algorithm: string | null = null
  await parseXml(
    xml,
    {
      open(name, attributes) {
        if (name === 'EncryptedData') {
          inData = true
          algorithm = null
        } else if (inData && name === 'EncryptionMethod') {
          algorithm ??= attributes.Algorithm ?? ''
        }
      },
      close(name) {
        if (name !== 'EncryptedData') return
        inData = false
        if (algorithm === null || !FONT_ALGORITHMS.has(algorithm)) found = true
      }
    },
    signal
  )
  return found
}

export async function isProtected(archive: EpubArchive, signal?: AbortSignal): Promise<boolean> {
  if (LICENCE_FILES.some((name) => archive.find(name))) return true
  const encryption = archive.find('META-INF/encryption.xml')
  if (!encryption) return false
  const data = await archive.read(encryption, MAX_META_BYTES)
  return encryptsContent(decodeText(data), signal)
}

/** Whether a content document is readable mark-up and not scrambled bytes. */
export function looksLikeMarkup(data: Buffer): boolean {
  const start = decodeText(data.subarray(0, SNIFFED_BYTES)).slice(0, SNIFFED_CHARS)
  return start.includes('<') && !start.includes('\0')
}

/**
 * Why a book without a single readable document cannot be read: a rights file
 * points to copy protection that is not declared otherwise.
 */
export function unreadableContent(archive: EpubArchive): LiteratureFileError {
  const rights = RIGHTS_FILES.some((name) => archive.find(name))
  return new LiteratureFileError(rights ? 'drm' : 'damaged')
}
