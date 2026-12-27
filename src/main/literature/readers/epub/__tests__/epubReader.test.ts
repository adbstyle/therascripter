// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getReader } from '../..'
import { epubReader } from '../epubReader'
import { epub, writeFixture, type OpfSpec, type ZipEntrySpec } from './epubFixtures'

const signal = new AbortController().signal
let dir: string
let count = 0

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'epub-reader-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const file = (spec: OpfSpec, extra: ZipEntrySpec[] = []): string =>
  writeFixture(dir, `${count++}.epub`, epub(spec, extra))

const page = (name: string, markup: string): ZipEntrySpec => ({
  name: `OEBPS/${name}`,
  data: `<html><body>${markup}</body></html>`
})

async function parts(path: string): Promise<unknown[]> {
  const opened = await epubReader.open(path, signal)
  try {
    const result: unknown[] = []
    for (let ord = 0; ord < opened.partCount; ord++) {
      result.push(await opened.readPart(ord, signal).catch((error) => error.code))
    }
    return result
  } finally {
    opened.close()
  }
}

const PICTURE = '<img src="bild.png"/>'

describe('epubReader', () => {
  it('is registered', () => {
    expect(getReader('epub')).toBe(epubReader)
  })

  it('names metadata and the number of documents', async () => {
    const path = file(
      {
        metadata: '<dc:title>Ein Buch</dc:title><dc:creator>Muster</dc:creator>',
        items: ['a.xhtml', 'b.xhtml']
      },
      [page('b.xhtml', '<p>Zwei</p>')]
    )

    await expect(epubReader.inspect(path, signal)).resolves.toEqual({
      metadata: { title: 'Ein Buch', author: 'Muster', year: null },
      partCount: 2
    })
  })

  it('counts pictures as missing text only behind the first text', async () => {
    const path = file({ items: ['cover.xhtml', 'a.xhtml', 'leer.xhtml', 'tafel.xhtml'] }, [
      page('cover.xhtml', PICTURE),
      page('a.xhtml', '<h1>Teil I</h1>'),
      page('leer.xhtml', '<div> </div>'),
      page('tafel.xhtml', PICTURE)
    ])

    await expect(parts(path)).resolves.toEqual([
      { kind: 'blank' },
      { kind: 'text', text: 'Teil I' },
      { kind: 'blank' },
      { kind: 'image' }
    ])
  })

  it('reports every picture of a book without text', async () => {
    const path = file({}, [page('a.xhtml', PICTURE)])

    await expect(parts(path)).resolves.toEqual([{ kind: 'image' }])
  })

  it('fails only the part of a missing document', async () => {
    const path = file({ items: ['a.xhtml', 'fehlt.xhtml'] })

    await expect(parts(path)).resolves.toEqual([{ kind: 'text', text: 'Hallo Welt' }, 'damaged'])
  })

  it.each<[string, Buffer, string]>([
    ['not an archive', Buffer.from('PK\x03\x04 kaputt'), 'damaged'],
    ['a wrong checksum', epub({}, [{ name: 'OEBPS/a.xhtml', data: 'x', statedCrc: 1 }]), 'damaged'],
    ['copy protection', epub({}, [{ name: 'META-INF/sinf.xml' }]), 'drm']
  ])('refuses %s', async (_, content, code) => {
    const path = writeFixture(dir, `${count++}.epub`, content)

    await expect(epubReader.inspect(path, signal)).rejects.toMatchObject({ code })
  })

  const nav = (id: string): string =>
    `<item id="${id}" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>`
  const NCX_ITEM = '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
  const NCX_ENTRY: ZipEntrySpec = {
    name: 'OEBPS/toc.ncx',
    data:
      '<ncx><navMap><navPoint><navLabel><text>Aus dem NCX</text></navLabel>' +
      '<content src="a.xhtml"/></navPoint></navMap></ncx>'
  }

  it.each<[string, string, ZipEntrySpec[], string[]]>([
    [
      'prefers the navigation document',
      nav('nav') + NCX_ITEM,
      [
        page('nav.xhtml', '<nav epub:type="toc"><ol><li><a href="a.xhtml">Nav</a></li></ol></nav>'),
        NCX_ENTRY
      ],
      ['Nav']
    ],
    [
      'falls back to the NCX',
      nav('nav') + NCX_ITEM,
      [page('nav.xhtml', ''), NCX_ENTRY],
      ['Aus dem NCX']
    ],
    ['has none without either', '', [], []]
  ])('table of contents: %s', async (_, manifest, extra, titles) => {
    const opened = await epubReader.open(file({ manifest }, extra), signal)
    try {
      const toc = await opened.readToc(signal)

      expect(toc.map((entry) => entry.title)).toEqual(titles)
    } finally {
      opened.close()
    }
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(epubReader.open(file({}), controller.signal)).rejects.toThrow()
  })
})
