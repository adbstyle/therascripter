// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tmpdir } from 'os'
import { join } from 'path'
import { checkDocuments, openBook } from '../epubBook'
import { encryptionXml, epub, writeFixture, type ZipEntrySpec } from './epubFixtures'

const signal = new AbortController().signal
const FONT_IDPF = 'http://www.idpf.org/2008/embedding'
const FONT_ADOBE = 'http://ns.adobe.com/pdf/enc#RC'
const AES = 'http://www.w3.org/2001/04/xmlenc#aes128-cbc'
const SCRAMBLED = Buffer.from([0x8f, 0x00, 0x13, 0xfe, 0x42, 0x99])
let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'epub-protection-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

async function check(extra: ZipEntrySpec[]): Promise<string> {
  const path = writeFixture(dir, `${Math.random()}.epub`, epub({}, extra))
  try {
    const book = await openBook(path, signal)
    try {
      await checkDocuments(book, signal)
    } finally {
      book.close()
    }
    return 'ok'
  } catch (error) {
    return (error as { code: string }).code
  }
}

const encryption = (data: string): ZipEntrySpec => ({ name: 'META-INF/encryption.xml', data })
const scrambled: ZipEntrySpec = { name: 'OEBPS/a.xhtml', data: SCRAMBLED }

describe('copy protection', () => {
  it.each<[string, ZipEntrySpec[]]>([
    ['Adobe', [encryption(encryptionXml(AES)), { name: 'META-INF/rights.xml' }, scrambled]],
    ['Apple', [{ name: 'META-INF/sinf.xml', data: '<sinf/>' }]],
    ['Readium LCP', [{ name: 'META-INF/license.lcpl', data: '{}' }]],
    [
      'an encryption entry without algorithm',
      [encryption('<encryption><EncryptedData/></encryption>')]
    ],
    ['a password on a document', [{ name: 'OEBPS/a.xhtml', data: '<p>x</p>', encrypted: true }]],
    ['scrambled text with a rights file in the root', [{ name: 'rights.xml' }, scrambled]],
    ['scrambled text with a rights file in META-INF', [{ name: 'META-INF/rights.xml' }, scrambled]]
  ])('recognises %s', async (_, extra) => {
    await expect(check(extra)).resolves.toBe('drm')
  })

  it.each([FONT_IDPF, FONT_ADOBE])('reads a book with disguised fonts (%s)', async (algorithm) => {
    await expect(check([encryption(encryptionXml(algorithm))])).resolves.toBe('ok')
  })

  it('reads a book with a rights file and readable text', async () => {
    await expect(check([{ name: 'rights.xml' }])).resolves.toBe('ok')
  })

  it('calls scrambled text without a rights file damaged', async () => {
    await expect(check([scrambled])).resolves.toBe('damaged')
  })
})
