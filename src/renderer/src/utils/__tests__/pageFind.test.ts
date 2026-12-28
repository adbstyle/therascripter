import { describe, it, expect, afterEach } from 'vitest'
import {
  buildFindIndex,
  findMatches,
  indexAtOrAfter,
  type FindMatch,
  revealElement
} from '../pageFind'

function render(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  return root
}

function found(root: Element, query: string): string[] {
  return findMatches(buildFindIndex(root), query).map(text)
}

function text(match: FindMatch): string {
  const range = document.createRange()
  range.setStart(match.startNode, match.startOffset)
  range.setEnd(match.endNode, match.endOffset)
  return range.toString()
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('pageFind', () => {
  it('findet über Inline-Elemente hinweg, nicht über Blöcke oder <br>', () => {
    const root = render('<p>Schla<strong>fstö</strong>rung</p><p>Ta</p><p>ge<br>buch</p>')
    expect(found(root, 'Schlafstörung')).toEqual(['Schlafstörung'])
    expect(found(root, 'Tage')).toEqual([])
    expect(found(root, 'gebuch')).toEqual([])
  })

  it('findet über einen Platzhalter-Chip hinweg, nicht über andere Knöpfe', () => {
    const button = (mark: string): string =>
      `<p>in <span ${mark} style="display: inline-flex"><span style="display: block">Ort 1</span></span> lange</p>`
    expect(found(render(button('data-find-inline')), 'in ort 1 lange')).toEqual(['in Ort 1 lange'])
    expect(found(render(button('')), 'in ort 1 lange')).toEqual([])
  })

  it('überspringt Unsichtbares und Eingabefelder', () => {
    const root = render(
      '<p>Wort</p><p hidden>Wort</p><div inert>Wort</div><span class="sr-only">Wort</span>' +
        '<div style="display: none">Wort</div><p style="visibility: hidden">Wort</p>' +
        '<textarea>Wort</textarea>'
    )
    expect(found(root, 'wort')).toHaveLength(1)
  })

  it('behandelt Umlaute in beiden Schreibweisen, ohne mitten im Zeichen zu beginnen', () => {
    const root = render('<p>Müller für Mueller</p>')
    expect(found(root, 'mueller')).toEqual(['Müller', 'Mueller'])
    expect(found(root, 'MÜLLER')).toEqual(['Müller', 'Mueller'])
    expect(found(root, 'er')).toEqual(['er', 'er'])
    expect(found(root, 'mu')).toEqual(['Mü', 'Mu'])
  })

  it('liest geschützte Leerzeichen als Leerzeichen und verwirft leere Anfragen', () => {
    const root = render('<p>10&nbsp;mg am\nAbend</p>')
    expect(found(root, '10 mg am abend')).toHaveLength(1)
    expect(found(root, '  ')).toEqual([])
  })

  it('setzt an der Stelle des bisherigen Treffers fort', () => {
    const root = render('<p>eins zwei</p><p>eins zwei</p>')
    const index = buildFindIndex(root)
    const zwei = findMatches(index, 'zwei')
    const eins = findMatches(index, 'eins')
    expect(indexAtOrAfter(eins, zwei[0])).toBe(1)
    expect(indexAtOrAfter(eins, zwei[1])).toBe(-1)
    root.firstElementChild!.remove()
    expect(indexAtOrAfter(eins, zwei[0])).toBe(-1)
  })
})

describe('revealElement', () => {
  it('centres an element near the edge of a scroll area and leaves a visible one', () => {
    document.body.innerHTML = '<div style="overflow-y: auto"><p><span></span></p></div>'
    const box = document.querySelector('div')!
    const target = document.querySelector('span')!
    Object.defineProperties(box, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 400 }
    })
    box.getBoundingClientRect = () => ({ top: 0, bottom: 400, height: 400 }) as DOMRect
    const at = (top: number): void => {
      target.getBoundingClientRect = () => ({ top, bottom: top + 20, height: 20 }) as DOMRect
      revealElement(target, document.body)
    }
    at(200)
    expect(box.scrollTop).toBe(0)
    at(600)
    expect(box.scrollTop).toBe(410)
  })
})
