import { writeFileSync } from 'fs'
import { join } from 'path'
import { crc32, deflateRawSync } from 'zlib'

/** ZIP and EPUB files built in the test, so that no file has to be kept in the repository. */

export interface ZipEntrySpec {
  name: string
  data?: string | Buffer
  /** Stored without compression. */
  stored?: boolean
  /** Name bytes without the UTF-8 flag. */
  rawName?: Buffer
  /** Sets the flag of a password-protected entry. */
  encrypted?: boolean
  /** Values that do not match the data. */
  statedSize?: number
  statedCrc?: number
}

export function zip(entries: ZipEntrySpec[]): Buffer {
  const files: Buffer[] = []
  const directory: Buffer[] = []
  const compressed = new Map<Buffer, Buffer>()
  let offset = 0
  for (const entry of entries) {
    const name = entry.rawName ?? Buffer.from(entry.name)
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '')
    let body = data
    if (!entry.stored) {
      body = compressed.get(data) ?? deflateRawSync(data)
      compressed.set(data, body)
    }
    const flags = (entry.rawName ? 0 : 0x800) | (entry.encrypted ? 1 : 0)
    // Version, flags, method, time, date, checksum, sizes, name length, extra length.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(flags, 2)
    common.writeUInt16LE(entry.stored ? 0 : 8, 4)
    common.writeUInt16LE(0x21, 8)
    common.writeUInt32LE(entry.statedCrc ?? crc32(data), 10)
    common.writeUInt32LE(body.length, 14)
    common.writeUInt32LE(entry.statedSize ?? data.length, 18)
    common.writeUInt16LE(name.length, 22)

    const local = Buffer.alloc(4)
    local.writeUInt32LE(0x04034b50)
    files.push(local, common, name, body)

    const central = Buffer.alloc(6)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    directory.push(central, common, tail, name)
    offset += 4 + common.length + name.length + body.length
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, ...directory, end])
}

export const CONTAINER =
  '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>' +
  '</rootfiles></container>'

export const PAGE = '<html><body><p>Hallo Welt</p></body></html>'

export interface OpfSpec {
  version?: string
  metadata?: string
  /** Hrefs relative to the package; item ids are `i0`, `i1`, … */
  items?: string[]
  /** Indices into `items`; all of them by default. */
  spine?: number[]
  manifest?: string
  spineAttributes?: string
}

export function opf(spec: OpfSpec = {}): string {
  const items = spec.items ?? ['a.xhtml']
  const spine = spec.spine ?? items.map((_, i) => i)
  return (
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="${spec.version ?? '3.0'}">` +
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">' +
    `${spec.metadata ?? '<dc:title>Ein Buch</dc:title>'}</metadata><manifest>` +
    items
      .map((href, i) => `<item id="i${i}" href="${href}" media-type="application/xhtml+xml"/>`)
      .join('') +
    `${spec.manifest ?? ''}</manifest><spine ${spec.spineAttributes ?? ''}>` +
    spine.map((i) => `<itemref idref="i${i}"/>`).join('') +
    '</spine></package>'
  )
}

/** A readable book; `extra` entries replace entries of the same name. */
export function epub(spec: OpfSpec = {}, extra: ZipEntrySpec[] = []): Buffer {
  const base: ZipEntrySpec[] = [
    { name: 'mimetype', data: 'application/epub+zip', stored: true },
    { name: 'META-INF/container.xml', data: CONTAINER },
    { name: 'OEBPS/content.opf', data: opf(spec) },
    { name: 'OEBPS/a.xhtml', data: PAGE }
  ]
  const replaced = new Set(extra.map((entry) => entry.name))
  return zip([...base.filter((entry) => !replaced.has(entry.name)), ...extra])
}

export function writeFixture(dir: string, name: string, content: Buffer): string {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

export const encryptionXml = (algorithm: string): string =>
  '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">' +
  `<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/>` +
  '<enc:CipherData><enc:CipherReference URI="OEBPS/a.xhtml"/></enc:CipherData>' +
  '</enc:EncryptedData></encryption>'
