// @vitest-environment node
import { chmodSync, mkdtempSync, rmSync } from 'fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tmpdir } from 'os'
import { join } from 'path'
import { performance } from 'perf_hooks'
import { openArchive } from '../epubArchive'
import { checkDocuments, openBook } from '../epubBook'
import { decodeText, parseXhtml, parseXml, resolveHref } from '../epubXml'
import { MAX_DEPTH, MAX_DOCUMENT_BYTES, PARSER_SLICE_CHARS } from '../limits'
import { epub, opf, PAGE, writeFixture, zip, type ZipEntrySpec } from './epubFixtures'

const signal = new AbortController().signal
let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'epub-archive-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const file = (content: Buffer): string => writeFixture(dir, `${Math.random()}.epub`, content)

/** The check of an import; resolves with the reason code, or 'ok'. */
async function check(content: Buffer): Promise<string> {
  const path = file(content)
  const start = performance.now()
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
  } finally {
    expect(performance.now() - start).toBeLessThan(2_000)
  }
}

async function readAll(content: Buffer, name: string, max = 1024): Promise<string> {
  const archive = await openArchive(file(content))
  try {
    return (await archive.read(archive.find(name)!, max)).toString()
  } finally {
    archive.close()
  }
}

describe('openArchive', () => {
  it('reads stored and compressed entries', async () => {
    const content = zip([
      { name: 'a.txt', data: 'gespeichert', stored: true },
      { name: 'b.txt', data: 'komprimiert' }
    ])
    await expect(readAll(content, 'a.txt')).resolves.toBe('gespeichert')
    await expect(readAll(content, 'b.txt')).resolves.toBe('komprimiert')
  })

  it('finds by exact name first, then ignoring case, and takes the first of two', async () => {
    const content = zip([
      { name: 'Text/A.xhtml', data: 'gross' },
      { name: 'text/a.xhtml', data: 'klein' },
      { name: 'text/a.xhtml', data: 'zweites' }
    ])
    await expect(readAll(content, 'text/a.xhtml')).resolves.toBe('klein')
    await expect(readAll(content, 'TEXT/A.XHTML')).resolves.toBe('gross')
  })

  it('normalises names and reads names without the UTF-8 flag', async () => {
    const content = zip([
      { name: '', rawName: Buffer.from([0x81, 0x2e, 0x74, 0x78, 0x74]), data: 'cp437' },
      { name: '', rawName: Buffer.from('a\u0308.txt'), data: 'zerlegt' }
    ])
    await expect(readAll(content, 'ü.txt')).resolves.toBe('cp437')
    await expect(readAll(content, 'ä.txt')).resolves.toBe('zerlegt')
  })

  it('ignores directories and names that leave the archive', async () => {
    const archive = await openArchive(
      file(zip([{ name: '../evil.txt' }, { name: '/etc/passwd' }, { name: 'dir/' }]))
    )
    for (const name of ['../evil.txt', '/etc/passwd', 'dir/']) {
      expect(archive.find(name)).toBeNull()
    }
    archive.close()
    archive.close()
  })

  it.each<[string, ZipEntrySpec, number, string]>([
    ['a wrong checksum', { name: 'a', data: 'Text', statedCrc: 1 }, 1024, 'damaged'],
    [
      'a stated size that is too small',
      { name: 'a', data: 'Text', statedSize: 2 },
      1024,
      'damaged'
    ],
    [
      'a stated size that is too large',
      { name: 'a', data: 'Text', statedSize: 9 },
      1024,
      'damaged'
    ],
    [
      'a wrong size of a stored entry',
      { name: 'a', data: 'Text', stored: true, statedSize: 2 },
      1024,
      'damaged'
    ],
    ['an entry above the limit', { name: 'a', data: 'Text' }, 3, 'damaged'],
    ['an encrypted entry', { name: 'a', data: 'Text', encrypted: true }, 1024, 'drm']
  ])('refuses %s', async (_, entry, max, code) => {
    await expect(readAll(zip([entry]), 'a', max)).rejects.toMatchObject({ code })
  })

  it('reports a truncated file, a missing file and a file without permission', async () => {
    await expect(openArchive(file(epub().subarray(0, -60)))).rejects.toMatchObject({
      code: 'damaged'
    })
    await expect(openArchive(join(dir, 'fehlt.epub'))).rejects.toMatchObject({ code: 'not-found' })
    if (process.getuid?.() === 0) return
    const locked = file(epub())
    chmodSync(locked, 0)
    await expect(openArchive(locked)).rejects.toMatchObject({ code: 'not-readable' })
  })
})

describe('checking a book', () => {
  it('accepts a readable book', async () => {
    await expect(check(epub())).resolves.toBe('ok')
  })

  it('tells a file without container apart', async () => {
    await expect(check(zip([{ name: 'word/document.xml', data: 'x' }]))).resolves.toBe(
      'wrong-format'
    )
  })

  it('refuses a book without package document or without any document', async () => {
    const container = '<container><rootfiles><rootfile full-path="x.opf"/></rootfiles></container>'
    await expect(
      check(epub({}, [{ name: 'META-INF/container.xml', data: container }]))
    ).resolves.toBe('damaged')
    await expect(check(epub({ spine: [] }))).resolves.toBe('damaged')
    await expect(check(epub({ items: ['fehlt.xhtml'] }))).resolves.toBe('damaged')
  })

  it('accepts missing documents as long as one is there', async () => {
    await expect(check(epub({ items: ['a.xhtml', 'fehlt.xhtml'] }))).resolves.toBe('ok')
  })

  it('checks the checksum of every document', async () => {
    const content = epub({ items: ['a.xhtml', 'b.xhtml'] }, [
      { name: 'OEBPS/b.xhtml', data: PAGE, statedCrc: 7 }
    ])
    await expect(check(content)).resolves.toBe('damaged')
  })

  it('ignores names and links that leave the archive', async () => {
    const content = epub({ items: ['../../../../etc/passwd', 'a.xhtml'] }, [
      { name: '../evil.txt', data: 'x' }
    ])
    await expect(check(content)).resolves.toBe('ok')
  })

  it('stops at one huge document', async () => {
    const huge = Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 'a')
    await expect(check(epub({}, [{ name: 'OEBPS/a.xhtml', data: huge }]))).resolves.toBe('damaged')
    await expect(
      check(epub({}, [{ name: 'OEBPS/a.xhtml', data: huge, statedSize: 100 }]))
    ).resolves.toBe('damaged')
  })

  it('stops at many large documents before reading them', async () => {
    const items = Array.from({ length: 9 }, (_, i) => `${i}.xhtml`)
    const documents = items.map((name) => ({
      name: `OEBPS/${name}`,
      data: PAGE,
      statedSize: 15 * 1024 * 1024
    }))
    await expect(check(epub({ items }, documents))).resolves.toBe('damaged')
  })

  it.each([
    ['paragraphs', '<p>a'.repeat(100_001)],
    ['characters', `<p>${'wort '.repeat(20_000)}`.repeat(101)]
  ])('refuses a book with too many %s in all its documents together', async (_, markup) => {
    const one = epub({}, [{ name: 'OEBPS/a.xhtml', data: markup }])
    await expect(check(one)).resolves.toBe('ok')
    const two = epub({ items: ['a.xhtml', 'b.xhtml'] }, [
      { name: 'OEBPS/a.xhtml', data: markup },
      { name: 'OEBPS/b.xhtml', data: markup }
    ])
    await expect(check(two)).resolves.toBe('damaged')
  })

  it('accepts a book with a single document that cannot be parsed', async () => {
    const content = epub({ items: ['a.xhtml', 'b.xhtml'] }, [
      { name: 'OEBPS/b.xhtml', data: '<div>'.repeat(MAX_DEPTH + 10) }
    ])
    await expect(check(content)).resolves.toBe('ok')
  })

  it('counts a document that is referenced 100 000 times once', async () => {
    const book = await openBook(file(epub({ spine: new Array(100_000).fill(0) })), signal)
    expect(book.package.spine).toEqual(['OEBPS/a.xhtml'])
    book.close()
    await expect(check(epub({ spine: new Array(100_000).fill(0) }))).resolves.toBe('ok')
  })

  it('refuses more than 5 000 documents', async () => {
    const items = Array.from({ length: 5_001 }, (_, i) => `${i}.xhtml`)
    await expect(check(epub({ items }))).resolves.toBe('damaged')
  })

  it('stops deep nesting in the package and in the container', async () => {
    const deep = '<x>'.repeat(2_000_000)
    await expect(check(epub({}, [{ name: 'OEBPS/content.opf', data: deep }]))).resolves.toBe(
      'damaged'
    )
    await expect(check(epub({}, [{ name: 'META-INF/container.xml', data: deep }]))).resolves.toBe(
      'damaged'
    )
  })

  it('stops many end tags in a deeply nested package', async () => {
    const content = '<x>'.repeat(999) + '</y>'.repeat(2_000_000)
    await expect(check(epub({}, [{ name: 'OEBPS/content.opf', data: content }]))).resolves.toBe(
      'damaged'
    )
  })

  it('does not expand entities of a document type definition', async () => {
    const dtd =
      '<!DOCTYPE package [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">' +
      '<!ENTITY f SYSTEM "file:///etc/passwd">]>'
    const content = dtd + opf({ metadata: '<dc:title>&b;&f;ok</dc:title>' })
    const book = await openBook(
      file(epub({}, [{ name: 'OEBPS/content.opf', data: content }])),
      signal
    )
    expect(book.package.titles[0].text).toBe('&b;&f;ok')
    book.close()
  })

  it('copes with a package that refines 50 000 creators', async () => {
    const metadata = Array.from(
      { length: 50_000 },
      (_, i) =>
        `<dc:creator id="c${i}">N</dc:creator><meta refines="#c${i}" property="role">aut</meta>`
    ).join('')
    await expect(check(epub({ metadata }))).resolves.toBe('ok')
  })

  it('stops when aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(openBook(file(epub()), controller.signal)).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})

describe('parsing', () => {
  async function events(markup: string, parse = parseXhtml): Promise<string> {
    const seen: string[] = []
    await parse(markup, {
      open: (name) => seen.push(`<${name}>`),
      text: (text) => seen.push(text),
      close: (name) => seen.push(`</${name}>`)
    })
    return seen.join('')
  }

  it('drops namespace prefixes and decodes named entities', async () => {
    await expect(events('<h:p>a&nbsp;b<br/></h:p>')).resolves.toBe('<p>a\u00a0b<br></br></p>')
  })

  it('gives the same text when a large document goes to the parser in slices', async () => {
    const body = 'Wort &amp; \u{1F600} '.repeat(PARSER_SLICE_CHARS / 4)
    let text = ''
    await parseXml(`<p>${body}</p>`, { text: (part) => (text += part) })
    expect(text).toBe(body.replaceAll('&amp;', '&'))
  })

  it('allows the maximum depth and no more', async () => {
    await expect(events('<div>'.repeat(MAX_DEPTH))).resolves.toContain('<div>')
    await expect(events('<div>'.repeat(MAX_DEPTH + 1))).rejects.toMatchObject({ code: 'damaged' })
  })

  it('stops between two slices when aborted', async () => {
    const controller = new AbortController()
    const promise = parseXml('a'.repeat(3 * PARSER_SLICE_CHARS), {}, controller.signal)
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it.each([
    ['UTF-8 with byte order mark', Buffer.from('\uFEFFÄ')],
    ['UTF-16 LE with byte order mark', Buffer.from('\uFEFFÄ', 'utf16le')],
    ['UTF-16 BE with byte order mark', Buffer.from('\uFEFFÄ', 'utf16le').swap16()],
    ['UTF-16 LE without mark', Buffer.from('<p>Ä', 'utf16le')],
    ['UTF-16 BE without mark', Buffer.from('<p>Ä', 'utf16le').swap16()],
    [
      'a declared encoding',
      Buffer.from('<?xml version="1.0" encoding="windows-1252"?>Ä', 'latin1')
    ],
    ['an unknown encoding', Buffer.from('<?xml version="1.0" encoding="x-nichts"?>Ä')],
    ['a wrong declaration of UTF-16', Buffer.from('<?xml version="1.0" encoding="UTF-16"?>Ä')]
  ])('decodes %s', (_, data) => {
    expect(decodeText(data)).toContain('Ä')
  })

  it.each([
    ['b.xhtml', 'OEBPS/Text/b.xhtml', null],
    ['../Images/a%20b.png?x=1#c%C3%A4', 'OEBPS/Images/a b.png', 'cä'],
    ['#note', 'OEBPS/Text/a.xhtml', 'note'],
    ['100%.xhtml', 'OEBPS/Text/100%.xhtml', null]
  ])('resolves %s', (href, path, fragment) => {
    expect(resolveHref('OEBPS/Text/a.xhtml', href)).toEqual({ path, fragment })
  })

  it.each([
    '',
    '/etc/passwd',
    'https://example.org/a',
    'file:///etc/passwd',
    '../../../x',
    '../..'
  ])('refuses the link «%s»', (href) => {
    expect(resolveHref('OEBPS/Text/a.xhtml', href)).toBeNull()
  })
})
