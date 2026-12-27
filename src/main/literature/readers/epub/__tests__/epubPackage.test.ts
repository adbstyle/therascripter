// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { epubMetadata, readContainer, readPackage } from '../epubPackage'
import { opf, type OpfSpec } from './epubFixtures'

const read = (spec: OpfSpec) => readPackage(opf(spec), 'OEBPS/content.opf')
const metadata = async (xml: string) => epubMetadata(await read({ metadata: xml }))

describe('readContainer', () => {
  it('takes the package document', async () => {
    const xml =
      '<c:container xmlns:c="x"><c:rootfiles>' +
      '<c:rootfile full-path="a.pdf" media-type="application/pdf"/>' +
      '<c:rootfile full-path="O%20S/content.opf" media-type="application/oebps-package+xml"/>' +
      '</c:rootfiles></c:container>'
    await expect(readContainer(xml)).resolves.toBe('O S/content.opf')
  })

  it('gives null without a usable path', async () => {
    await expect(readContainer('<container/>')).resolves.toBeNull()
    await expect(readContainer('<rootfile full-path="../x.opf"/>')).resolves.toBeNull()
  })
})

describe('readPackage', () => {
  it('lists different documents in reading order, with those outside the flow', async () => {
    const book = await readPackage(
      opf({ items: ['b.xhtml', 'Text/a%20b.xhtml'], spine: [1, 0, 1, 7] }).replace(
        '<itemref idref="i0"/>',
        '<itemref idref="i0" linear="no"/>'
      ),
      'OEBPS/content.opf'
    )
    expect(book.spine).toEqual(['OEBPS/Text/a b.xhtml', 'OEBPS/b.xhtml'])
    expect(book.navPath).toBeNull()
    expect(book.ncxPath).toBeNull()
  })

  it('finds the navigation document of EPUB 3', async () => {
    const book = await read({
      manifest: '<item id="n" href="nav.xhtml" properties="scripted nav"/>'
    })
    expect(book.navPath).toBe('OEBPS/nav.xhtml')
  })

  it('finds the NCX by the spine attribute, otherwise by media type', async () => {
    const manifest =
      '<item id="x" href="other.ncx" media-type="application/x-dtbncx+xml"/>' +
      '<item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
    const named = await read({ version: '2.0', manifest, spineAttributes: 'toc="toc"' })
    expect(named.ncxPath).toBe('OEBPS/toc.ncx')
    const typed = await read({ version: '2.0', manifest })
    expect(typed.ncxPath).toBe('OEBPS/other.ncx')
  })
})

describe('epubMetadata', () => {
  it('reads EPUB 2 roles and events', async () => {
    await expect(
      metadata(
        '<dc:title>T &amp; T</dc:title><dc:creator opf:role="trl">Übersetzerin</dc:creator>' +
          '<dc:creator opf:role="aut">Erste</dc:creator><dc:creator opf:role="aut">Zweite</dc:creator>' +
          '<dc:date opf:event="modification">2020-01-01</dc:date>' +
          '<dc:date opf:event="publication">1987-05-01</dc:date>'
      )
    ).resolves.toEqual({ title: 'T & T', author: 'Erste; Zweite', year: 1987 })
  })

  it('reads EPUB 3 refinements, also when they come first', async () => {
    await expect(
      metadata(
        '<meta refines="#t2" property="title-type">main</meta>' +
          '<dc:title id="t1">Reihe</dc:title><dc:title id="t2">Haupttitel</dc:title>' +
          '<dc:creator id="c1">Zeichnerin</dc:creator>' +
          '<meta refines="#c1" property="role" scheme="marc:relators">ill</meta>' +
          '<dc:creator id="c2">Autorin</dc:creator>' +
          '<meta refines="#c2" property="role">aut</meta>' +
          '<meta property="dcterms:modified">2024-01-01T00:00:00Z</meta>' +
          '<dc:date>2001</dc:date>'
      )
    ).resolves.toEqual({ title: 'Haupttitel', author: 'Autorin', year: 2001 })
  })

  it('takes all creators if none is named as author', async () => {
    const { author } = await metadata(
      '<dc:creator>Eins</dc:creator><dc:creator opf:role="edt">Zwei</dc:creator>'
    )
    expect(author).toBe('Eins; Zwei')
  })

  it('treats junk and the placeholder date of Calibre as missing', async () => {
    await expect(
      metadata(
        '<dc:title>Unknown</dc:title><dc:creator>  </dc:creator>' +
          '<dc:date>0101-01-01T00:00:00+00:00</dc:date>'
      )
    ).resolves.toEqual({ title: null, author: null, year: null })
  })

  it('ignores elements of the same name outside the metadata', async () => {
    const book = await read({ metadata: '', manifest: '<title>Nein</title>' })
    expect(epubMetadata(book).title).toBeNull()
  })
})
