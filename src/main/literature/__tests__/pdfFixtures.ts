import { createHash } from 'crypto'

/** Small PDFs built in the test, so that no file has to be kept in the repository. */

export interface PdfLine {
  text: string
  x?: number
  /** Baseline, measured from the bottom of the page (A4: 842 high). */
  y: number
  size?: number
  /** Written from bottom to top, so that it reads level on a page turned by 90. */
  vertical?: boolean
}

export interface PdfBookmark {
  /** Written as UTF-16, as many programs do. */
  title: string
  /** Index of the target page; without it the bookmark has no target. */
  page?: number
  /** Top of the target on that page. */
  y?: number
  /** The target goes into the name tree and the bookmark names it. */
  named?: string
  /** Instead of a target, as written in the file, e.g. `/Dest (nowhere)`. */
  raw?: string
  items?: PdfBookmark[]
}

export interface PdfOptions {
  outline?: PdfBookmark[]
  info?: Record<string, string>
  xmp?: string
  /** A password is needed to open the file. */
  password?: string
  /** Width and height of every page in points; A4 by default. */
  size?: [number, number]
  /** Clockwise rotation of every page in degrees. */
  rotate?: number
}

const PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex'
)

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255
    ;[s[i], s[j]] = [s[j], s[i]]
  }
  let i = 0
  let j = 0
  return Buffer.from(
    data.map((byte) => {
      i = (i + 1) & 255
      j = (j + s[i]) & 255
      ;[s[i], s[j]] = [s[j], s[i]]
      return byte ^ s[(s[i] + s[j]) & 255]
    })
  )
}

const md5 = (data: Buffer): Buffer => createHash('md5').update(data).digest()

/** Standard security handler, revision 2. Only the password check is real. */
function encryption(password: string, id: Buffer): string {
  const padded = Buffer.concat([Buffer.from(password, 'latin1'), PADDING]).subarray(0, 32)
  const owner = rc4(md5(padded).subarray(0, 5), padded)
  const permissions = Buffer.from([0xfc, 0xff, 0xff, 0xff])
  const key = md5(Buffer.concat([padded, owner, permissions, id])).subarray(0, 5)
  const user = rc4(key, PADDING)
  return `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> >>`
}

const literal = (text: string): string => `(${text.replace(/[\\()]/g, '\\$&')})`

const utf16 = (text: string): string =>
  `<feff${Buffer.from(text, 'utf16le').swap16().toString('hex')}>`

export function makePdf(pages: PdfLine[][], options: PdfOptions = {}): Buffer {
  const objects: string[] = []
  const add = (body: string): number => objects.push(body)
  const stream = (content: string, dictionary = ''): string =>
    `<< ${dictionary}/Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`

  const catalog = add('')
  const tree = add('')
  const font = add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  )
  const [width, height] = options.size ?? [595, 842]
  const rotation = options.rotate ? `/Rotate ${options.rotate} ` : ''
  const kids = pages.map((lines) => {
    const content = lines
      .map(
        ({ text, x = 72, y, size = 11, vertical }) =>
          `BT /F1 ${size} Tf ${vertical ? '0 1 -1 0' : '1 0 0 1'} ${x} ${y} Tm ${literal(text)} Tj ET`
      )
      .join('\n')
    const contents = add(stream(content))
    return add(
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${width} ${height}] ${rotation}/Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${contents} 0 R >>`
    )
  })
  objects[tree - 1] =
    `<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`

  let metadata = ''
  if (options.xmp !== undefined) {
    const xmp = Buffer.from(options.xmp, 'utf8').toString('latin1')
    metadata = ` /Metadata ${add(stream(xmp, '/Type /Metadata /Subtype /XML '))} 0 R`
  }
  let outlines = ''
  if (options.outline?.length) {
    const named = new Map<string, string>()
    const addLevel = (items: PdfBookmark[], parent: number): [number, number] => {
      const ids = items.map(() => add(''))
      items.forEach((item, i) => {
        let entry = `/Title ${utf16(item.title)} /Parent ${parent} 0 R`
        if (i > 0) entry += ` /Prev ${ids[i - 1]} 0 R`
        if (i < items.length - 1) entry += ` /Next ${ids[i + 1]} 0 R`
        if (item.page !== undefined) {
          const target = `[${kids[item.page]} 0 R /XYZ 0 ${item.y ?? height} 0]`
          if (item.named === undefined) entry += ` /Dest ${target}`
          else {
            named.set(item.named, target)
            entry += ` /Dest ${literal(item.named)}`
          }
        }
        if (item.raw !== undefined) entry += ` ${item.raw}`
        if (item.items?.length) {
          const [first, last] = addLevel(item.items, ids[i])
          entry += ` /First ${first} 0 R /Last ${last} 0 R`
        }
        objects[ids[i] - 1] = `<< ${entry} >>`
      })
      return [ids[0], ids[ids.length - 1]]
    }
    const root = add('')
    const [first, last] = addLevel(options.outline, root)
    objects[root - 1] = `<< /Type /Outlines /First ${first} 0 R /Last ${last} 0 R >>`
    outlines = ` /Outlines ${root} 0 R`
    if (named.size > 0) {
      const names = [...named]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, target]) => `${literal(name)} ${target}`)
      outlines += ` /Names << /Dests << /Names [${names.join(' ')}] >> >>`
    }
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R${metadata}${outlines} >>`

  let trailer = `/Root ${catalog} 0 R`
  if (options.info) {
    const entries = Object.entries(options.info)
      .map(([key, value]) => `/${key} ${literal(value)}`)
      .join(' ')
    trailer += ` /Info ${add(`<< ${entries} >>`)} 0 R`
  }
  if (options.password !== undefined) {
    const id = md5(Buffer.from('fixture'))
    const hex = id.toString('hex')
    trailer += ` /Encrypt ${add(encryption(options.password, id))} 0 R /ID [<${hex}> <${hex}>]`
  }

  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((body, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} ${trailer} >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}
