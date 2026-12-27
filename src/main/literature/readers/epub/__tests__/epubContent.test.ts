// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { cleanLiteratureText } from '../../../../../shared/utils/literatureText'
import { readContent, textBudget } from '../epubContent'
import { decodeText } from '../epubXml'

const body = (markup: string): string =>
  `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Kopf</title><style>p{}</style></head><body>${markup}</body></html>`

const blocks = async (markup: string): Promise<string[]> => (await readContent(body(markup))).blocks

describe('readContent', () => {
  it('splits at block elements, table rows and line breaks', async () => {
    await expect(
      blocks(
        '<h1>Titel</h1><p>Ein <em>wich</em>tiger\n  Satz.<br/>Zweite Zeile</p>' +
          '<table><tr><td>a</td><td>b</td></tr><tr><th>c</th></tr></table>'
      )
    ).resolves.toEqual(['Titel', 'Ein wichtiger Satz.', 'Zweite Zeile', 'a b', 'c'])
  })

  it('handles self-closing elements, entities and CDATA', async () => {
    await expect(
      blocks(
        '<p><a id="x"/>A&nbsp;&amp;&#233; &eigen;</p><script/><p><![CDATA[1 < 2]]></p><p>Ende</p>'
      )
    ).resolves.toEqual(['A &é &eigen;', '1 < 2', 'Ende'])
  })

  it('leaves out what is not the wording of the book', async () => {
    await expect(
      blocks(
        '<nav epub:type="toc"><ol><li><a href="a">Inhalt</a></li></ol></nav>' +
          '<nav epub:type="landmarks"><p>Orte</p></nav>' +
          '<p>漢<ruby>字<rp>(</rp><rt>ji</rt><rp>)</rp></ruby></p>' +
          '<p>Vor<span epub:type="pagebreak" id="p3">3</span> <span role="doc-pagebreak">4</span>nach</p>' +
          '<div hidden=""><p>versteckt</p></div><object><p>Ersatz</p></object>' +
          '<svg><title>Bildtitel</title><text>Im Bild</text></svg><img alt="Alternativtext" src="b.png"/>'
      )
    ).resolves.toEqual(['漢字', 'Vor nach', 'Im Bild'])
  })

  it('records the block of every anchor and whether there is a picture', async () => {
    const content = await readContent(
      body(
        '<h1 id="a">Eins</h1><p>Text <span id="b">mitten</span></p><a name="c"></a><p>Drei</p><p id="d"></p>'
      )
    )

    expect(Object.fromEntries(content.anchors)).toEqual({ a: 0, b: 1, c: 2, d: 3 })
    expect(content.hasImage).toBe(false)
    await expect(readContent(body('<svg><image href="c.jpg"/></svg>'))).resolves.toMatchObject({
      blocks: [],
      hasImage: true
    })
  })

  it('keeps the invariant of cleaned text', async () => {
    const result = await blocks('<p>\uFB01n\u00ADden\u2028weiter</p><p> </p><p>Zwei</p>')

    expect(result).toEqual(['finden weiter', 'Zwei'])
    expect(cleanLiteratureText(result.join('\n'))).toBe(result.join('\n'))
  })

  it('gives the same result for a document parsed in slices', async () => {
    const paragraphs = Array.from({ length: 30_000 }, (_, i) => `Absatz ${i} mit etwas Text.`)
    const markup = paragraphs.map((text) => `<p>${text}</p>`).join('')
    expect(markup.length).toBeGreaterThan(1_000_000)

    await expect(blocks(markup)).resolves.toEqual(paragraphs)
  })

  it('refuses very deep nesting', async () => {
    await expect(readContent(body('<div>'.repeat(5_000)))).rejects.toMatchObject({
      code: 'damaged'
    })
  })

  it.each<[string, Buffer]>([
    ['UTF-16', Buffer.from(`\uFEFF${body('<p>Grüsse</p>')}`, 'utf16le')],
    [
      'windows-1252',
      Buffer.from('<?xml version="1.0" encoding="windows-1252"?><p>Gr\xfcsse</p>', 'latin1')
    ]
  ])('reads %s', async (_, data) => {
    await expect(readContent(decodeText(data))).resolves.toMatchObject({ blocks: ['Grüsse'] })
  })
})

describe('text budget', () => {
  it.each([
    ['characters', { chars: 7, blocks: 100 }],
    ['paragraphs', { chars: 100, blocks: 3 }]
  ])('is shared by the documents and limits the %s', async (_, budget) => {
    const document = body('<p>ab</p><p>cd</p>')

    await expect(readContent(document, undefined, budget)).resolves.toMatchObject({
      blocks: ['ab', 'cd']
    })
    await expect(readContent(document, undefined, budget)).rejects.toMatchObject({
      code: 'damaged'
    })
  })

  it('allows 20 million characters in 200 000 paragraphs', () => {
    expect(textBudget()).toEqual({ chars: 20_000_000, blocks: 200_000 })
  })
})
