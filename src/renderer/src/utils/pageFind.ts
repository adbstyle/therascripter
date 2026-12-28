import {
  normalizeSearchText,
  normalizeWithMap,
  originalEnd,
  type NormalizedSearchText
} from '../../../shared/utils/search-normalize'

/**
 * Auf der Seite suchen (⌘F) auf dem DOM. Markiert wird nur über die CSS Custom
 * Highlight API: keine Hüllelemente, keine ProseMirror-Transaktion, keine
 * Textauswahl — das Editor-Dokument bleibt unberührt, sonst löste die Suche
 * einen Autosave aus.
 */

export interface FindSegment extends NormalizedSearchText {
  nodes: Text[]
  /** Position jedes Textknotens im zusammengesetzten Text. */
  starts: number[]
  block: Element
}

export interface FindMatch {
  startNode: Text
  startOffset: number
  endNode: Text
  endOffset: number
  segment: FindSegment
}

const SKIPPED_TAGS = new Set(['script', 'style', 'svg', 'input', 'textarea', 'select', 'noscript'])
const HIGHLIGHT = 'page-find'
const HIGHLIGHT_ACTIVE = 'page-find-active'
/** Abstand zum Rand, unter dem ein Treffer in die Mitte gerückt wird. */
const MARGIN_TOP = 64
const MARGIN_BOTTOM = 24

/** 1:1 in der Länge, damit die Offsets gültig bleiben. */
const plainSpaces = (text: string): string => text.replace(/[\u00a0\n\t]/g, ' ')

export function buildFindIndex(root: Element): FindSegment[] {
  const segments: FindSegment[] = []
  let nodes: Text[] = []
  let starts: number[] = []
  let parts: string[] = []
  let length = 0
  let block = root

  const flush = (): void => {
    if (nodes.length === 0) return
    const text = plainSpaces(parts.join(''))
    if (text.trim()) segments.push({ nodes, starts, block, ...normalizeWithMap(text) })
    nodes = []
    starts = []
    parts = []
    length = 0
  }

  // `joined`: im Fliesstext stehende Bausteine (Platzhalter-Chip) trennen trotz
  // ihres `inline-flex` nicht, sonst endete ein Treffer an jedem Platzhalter
  const walk = (element: Element, parentBlock: Element, inJoined: boolean): void => {
    if (SKIPPED_TAGS.has(element.localName)) return
    if (element.matches('[hidden], [inert], .sr-only')) return
    if (element.localName === 'br') return flush()
    const style = getComputedStyle(element)
    if (style.display === 'none') return
    const joined = inJoined || element.hasAttribute('data-find-inline')
    const breaks = !joined && !['inline', 'contents', ''].includes(style.display)
    const own = breaks ? element : parentBlock
    if (breaks) flush()
    const visible = style.visibility !== 'hidden'
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child instanceof Element) walk(child, own, joined)
      else if (visible && child instanceof Text && child.data.length > 0) {
        if (nodes.length === 0) block = own
        nodes.push(child)
        starts.push(length)
        parts.push(child.data)
        length += child.data.length
      }
    }
    if (breaks) flush()
  }

  walk(root, root, false)
  flush()
  return segments
}

/** Index des letzten Textknotens, der bei `offset` oder davor beginnt. */
function nodeAt(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (starts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low
}

export function findMatches(index: FindSegment[], query: string): FindMatch[] {
  const needle = normalizeSearchText(plainSpaces(query))
  const matches: FindMatch[] = []
  if (!needle.trim()) return matches
  for (const segment of index) {
    const { normalized, toOriginal, nodes, starts } = segment
    let from = 0
    for (;;) {
      const at = normalized.indexOf(needle, from)
      if (at < 0) break
      // Nie mitten in einem Zeichen beginnen: «er» fände sonst «für» («fuer»)
      if (at > 0 && toOriginal[at] === toOriginal[at - 1]) {
        from = at + 1
        continue
      }
      from = at + needle.length
      const start = toOriginal[at]
      const end = originalEnd(segment, from)
      const first = nodeAt(starts, start)
      const last = nodeAt(starts, end - 1)
      matches.push({
        startNode: nodes[first],
        startOffset: start - starts[first],
        endNode: nodes[last],
        endOffset: end - starts[last],
        segment
      })
    }
  }
  return matches
}

export function matchRange(match: FindMatch): StaticRange {
  return new StaticRange({
    startContainer: match.startNode,
    startOffset: match.startOffset,
    endContainer: match.endNode,
    endOffset: match.endOffset
  })
}

/** Lage eines Treffers; null, wenn nicht messbar (veralteter Knoten, jsdom). */
function matchRect(match: FindMatch): DOMRect | null {
  if (!match.startNode.isConnected || !match.endNode.isConnected) return null
  const range = document.createRange()
  if (typeof range.getBoundingClientRect !== 'function') return null
  // Ein inzwischen gekürzter Textknoten darf nicht werfen
  range.setStart(match.startNode, Math.min(match.startOffset, match.startNode.length))
  range.setEnd(match.endNode, Math.min(match.endOffset, match.endNode.length))
  return range.getBoundingClientRect()
}

function scrolls(element: Element): boolean {
  const { overflowY } = getComputedStyle(element)
  return (
    (overflowY === 'auto' || overflowY === 'scroll') && element.scrollHeight > element.clientHeight
  )
}

/** Rückt das Ziel in jedem Scrollbereich bis `root` in die Mitte, wenn es am Rand liegt. */
function reveal(from: Element | null, root: Element, measure: () => DOMRect | null): void {
  let element = from
  while (element) {
    if (scrolls(element)) {
      // Nach dem Scrollen eines inneren Bereichs neu messen
      const rect = measure()
      if (!rect) return
      const box = element.getBoundingClientRect()
      if (rect.top - box.top < MARGIN_TOP || box.bottom - rect.bottom < MARGIN_BOTTOM) {
        element.scrollTop += rect.top + rect.height / 2 - (box.top + box.height / 2)
      }
    }
    if (element === root) break
    element = element.parentElement
  }
}

export function revealMatch(match: FindMatch, root: Element): void {
  reveal(match.startNode.parentElement, root, () => matchRect(match))
}

export function revealElement(target: Element, root: Element): void {
  reveal(target.parentElement, root, () => target.getBoundingClientRect())
}

export function firstMatchFromView(matches: FindMatch[], root: Element): number {
  const tops = new Map<Element, number>()
  const viewTop = (block: Element): number => {
    let top = tops.get(block)
    if (top === undefined) {
      let element: Element | null = block
      while (element && element !== root && !scrolls(element)) element = element.parentElement
      top = (element ?? root).getBoundingClientRect().top
      tops.set(block, top)
    }
    return top
  }
  const bottoms = new Map<Element, number>()
  for (let i = 0; i < matches.length; i++) {
    const { block } = matches[i].segment
    let bottom = bottoms.get(block)
    if (bottom === undefined) {
      bottom = block.getBoundingClientRect().bottom
      bottoms.set(block, bottom)
    }
    const top = viewTop(block)
    if (bottom <= top) continue
    const rect = matchRect(matches[i])
    if (rect && rect.bottom <= top) continue
    return i
  }
  return 0
}

export function indexAtOrAfter(matches: FindMatch[], previous: FindMatch): number {
  const { startNode, startOffset } = previous
  if (!startNode.isConnected) return -1
  let low = 0
  let high = matches.length
  while (low < high) {
    const mid = (low + high) >> 1
    const match = matches[mid]
    const before =
      match.startNode === startNode
        ? match.startOffset < startOffset
        : !(startNode.compareDocumentPosition(match.startNode) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (before) low = mid + 1
    else high = mid
  }
  return low < matches.length ? low : -1
}

let painted: FindMatch[] | null = null

export function paintMatches(matches: FindMatch[], activeIndex: number): void {
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  if (painted !== matches) {
    painted = matches
    // Einzeln hinzufügen: als Argumente gespreizt sprengten viele Treffer den Stack
    const all = new Highlight()
    for (const match of matches) all.add(matchRange(match))
    CSS.highlights.set(HIGHLIGHT, all)
  }
  const match = matches[activeIndex]
  if (!match) {
    CSS.highlights.delete(HIGHLIGHT_ACTIVE)
    return
  }
  const active = new Highlight(matchRange(match))
  active.priority = 1
  CSS.highlights.set(HIGHLIGHT_ACTIVE, active)
}

export function clearPaint(): void {
  painted = null
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  CSS.highlights.delete(HIGHLIGHT)
  CSS.highlights.delete(HIGHLIGHT_ACTIVE)
}
