// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { readContent } from '../epubContent'
import { readNav, readNcx, resolveToc } from '../epubToc'

const SPINE = ['OEBPS/a.xhtml', 'OEBPS/Text/b.xhtml']

const NAV =
  '<html><body><nav epub:type="landmarks"><ol><li><a href="a.xhtml">Cover</a></li></ol></nav>' +
  '<nav epub:type="toc"><h2>Inhalt</h2><ol>' +
  '<li><span>Teil <em>I</em></span><ol>' +
  '<li><a href="a.xhtml">Erstes\n Kapitel</a></li>' +
  '<li><a href="Text/b.xhtml#mitte">Zweites Kapitel</a></li></ol></li>' +
  '<li><a href="fehlt.xhtml">Ausserhalb</a><ol><li><a href="Text/B.xhtml#weg">Kind</a></li></ol></li>' +
  '<li><a href="a.xhtml"><img src="x.png"/></a></li>' +
  '</ol></nav></body></html>'

const NCX =
  '<ncx><docTitle><text>Buch</text></docTitle><navMap>' +
  '<navPoint><navLabel><text>Kapitel</text></navLabel><content src="a.xhtml"/>' +
  '<navPoint><navLabel><text>Abschnitt</text></navLabel><content src="Text/b.xhtml#mitte"/>' +
  '</navPoint></navPoint></navMap></ncx>'

const anchorsOf = (): ReturnType<typeof readContent> =>
  readContent('<p>Anfang</p><p id="mitte">Mitte</p>')

describe('table of contents', () => {
  it('reads the navigation document', async () => {
    const parse = vi.fn(anchorsOf)

    const toc = await resolveToc(await readNav(NAV, 'OEBPS/nav.xhtml'), SPINE, parse)

    expect(toc).toEqual([
      { level: 1, title: 'Teil I', part: 0, para: 0 },
      { level: 2, title: 'Erstes Kapitel', part: 0, para: 0 },
      { level: 2, title: 'Zweites Kapitel', part: 1, para: 1 },
      // The parent points outside the book, the child stays and moves up; unknown anchor
      { level: 1, title: 'Kind', part: 1, para: 0 }
    ])
    expect(parse).toHaveBeenCalledOnce()
  })

  it('reads an NCX', async () => {
    const toc = await resolveToc(await readNcx(NCX, 'OEBPS/toc.ncx'), SPINE, anchorsOf)

    expect(toc).toEqual([
      { level: 1, title: 'Kapitel', part: 0, para: 0 },
      { level: 2, title: 'Abschnitt', part: 1, para: 1 }
    ])
  })

  it('keeps an entry of an unreadable document at its start', async () => {
    const toc = await resolveToc(await readNcx(NCX, 'OEBPS/toc.ncx'), SPINE, async () => null)

    expect(toc[1]).toMatchObject({ part: 1, para: 0 })
  })
})
