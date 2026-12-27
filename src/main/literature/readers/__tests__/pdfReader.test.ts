import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { makePdf, type PdfLine } from '../../__tests__/pdfFixtures'
import { getReader } from '..'
import { pdfReader } from '../pdfReader'

const signal = (): AbortSignal => new AbortController().signal

const BODY: PdfLine[] = [
  { text: 'Die Bindungstheorie beschreibt, wie Kinder Nähe suchen', y: 500 },
  { text: 'und wie diese Erfahrung spätere Beziehungen prägt.', y: 487 }
]
const STAMP: PdfLine = {
  text: 'This content downloaded from an archive on Monday, 4 January',
  y: 30,
  size: 8
}
const SHORT: PdfLine = { text: 'Teil eins', y: 500 }

let dir: string
let count = 0

function file(content: Buffer | string): string {
  const path = join(dir, `${++count}.pdf`)
  writeFileSync(path, content)
  return path
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pdf-reader-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('pdfReader', () => {
  it('reports metadata and the number of pages', async () => {
    const xmp =
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description><dc:creator><rdf:Seq><rdf:li>Ana Muster</rdf:li><rdf:li>Ben Beispiel</rdf:li></rdf:Seq></dc:creator>' +
      '<prism:publicationDate>1999-03-01</prism:publicationDate></rdf:Description></rdf:RDF></x:xmpmeta>'
    const path = file(makePdf([BODY, BODY], { info: { Title: 'Bindung' }, xmp }))
    expect(await pdfReader.inspect(path, signal())).toEqual({
      metadata: { title: 'Bindung', author: 'Ana Muster; Ben Beispiel', year: 1999 },
      partCount: 2
    })
  })

  it('tells a text page from a page that needs recognition', async () => {
    const path = file(makePdf([BODY, [SHORT], [STAMP], [], [...BODY, STAMP]]))
    const opened = await pdfReader.open(path, signal())
    try {
      expect(opened.partCount).toBe(5)
      expect(await opened.readPart(0, signal())).toEqual({
        kind: 'text',
        text: 'Die Bindungstheorie beschreibt, wie Kinder Nähe suchen und wie diese Erfahrung spätere Beziehungen prägt.'
      })
      expect(await opened.readPart(1, signal())).toEqual({ kind: 'scan', text: 'Teil eins' })
      expect(await opened.readPart(2, signal())).toEqual({ kind: 'scan', text: STAMP.text })
      expect(await opened.readPart(3, signal())).toEqual({ kind: 'scan', text: '' })
      expect((await opened.readPart(4, signal())).kind).toBe('text')
      expect(await opened.readToc(signal())).toEqual([])
    } finally {
      opened.close()
    }
  })

  it('stops when aborted', async () => {
    const path = file(makePdf([BODY]))
    const aborted = AbortSignal.abort()
    await expect(pdfReader.inspect(path, aborted)).rejects.not.toHaveProperty('code', 'damaged')
    const opened = await pdfReader.open(path, signal())
    await expect(opened.readPart(0, aborted)).rejects.toThrow('abgebrochen')
    opened.close()
  })

  it('can be closed twice', async () => {
    const opened = await pdfReader.open(file(makePdf([BODY])), signal())
    opened.close()
    expect(() => opened.close()).not.toThrow()
  })

  it.each([
    ['password', () => file(makePdf([BODY], { password: 'geheim' }))],
    ['damaged', () => file(makePdf([BODY]).subarray(0, 40))],
    ['damaged', () => file('kein PDF')],
    ['not-found', () => join(dir, 'fehlt.pdf')]
  ])('names the reason %s', async (code, path) => {
    await expect(pdfReader.inspect(path(), signal())).rejects.toMatchObject({ code })
  })

  it('is the reader for PDF', () => {
    expect(getReader('pdf')).toBe(pdfReader)
    expect(getReader('epub')).toBeNull()
  })
})
