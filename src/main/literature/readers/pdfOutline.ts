import { setImmediate as yieldToApp } from 'timers/promises'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { LiteratureTocEntry } from '../../../shared/types/Literature'
import { abortable } from '../../utils/abortable'
import { MAX_TOC_ENTRIES, promotedLevels, tocTitle } from './toc'

/** The table of contents of a PDF: its bookmarks, each pointing at a page. */

/** After this many entries the app gets its turn. */
const SLICE = 50
/** pdfjs never answers for absurdly deep bookmarks; the lane must not wait for it. */
const OUTLINE_TIMEOUT_MS = 30_000

interface OutlineItem {
  title: string
  dest: string | unknown[] | null
  items: OutlineItem[]
}

interface Bookmark {
  level: number
  title: string
  dest: OutlineItem['dest']
  parent: number | null
}

interface Target {
  /** Page index. */
  part: number
  /** Page and coordinates, to tell places apart. */
  place: string
}

async function outlineOf(
  doc: PDFDocumentProxy,
  signal: AbortSignal
): Promise<OutlineItem[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('outline timeout')), OUTLINE_TIMEOUT_MS)
  })
  try {
    return await abortable<OutlineItem[] | null>(Promise.race([doc.getOutline(), late]), signal)
  } finally {
    clearTimeout(timer)
  }
}

/** The bookmarks in reading order, without recursion. */
function flatten(outline: OutlineItem[]): Bookmark[] {
  const bookmarks: Bookmark[] = []
  const stack = [{ items: outline, next: 0, parent: null as number | null }]
  while (stack.length > 0 && bookmarks.length < MAX_TOC_ENTRIES) {
    const frame = stack[stack.length - 1]
    const item = frame.items[frame.next++]
    if (!item) {
      stack.pop()
      continue
    }
    bookmarks.push({
      level: stack.length,
      title: tocTitle(item.title),
      dest: item.dest,
      parent: frame.parent
    })
    stack.push({ items: item.items, next: 0, parent: bookmarks.length - 1 })
  }
  return bookmarks
}

/**
 * Bookmarks become pages. Entries without title or target are dropped, their
 * children stay and move up; a heading without target takes the one of its first child that
 * has one. A target that is broken or leads elsewhere is no target. Empty if
 * all entries point at the same place, which says nothing.
 */
export async function readPdfOutline(
  doc: PDFDocumentProxy,
  signal: AbortSignal
): Promise<LiteratureTocEntry[]> {
  const outline = await outlineOf(doc, signal)
  if (!outline) return []
  const bookmarks = flatten(outline)

  const named = new Map<string, unknown>()
  const pages = new Map<string, number | null>()

  async function pageOf(page: unknown): Promise<number | null> {
    if (typeof page === 'number') {
      return Number.isInteger(page) && page >= 0 && page < doc.numPages ? page : null
    }
    const { num, gen } = (page ?? {}) as { num?: unknown; gen?: unknown }
    if (!Number.isInteger(num) || !Number.isInteger(gen)) return null
    const key = `${num} ${gen}`
    let index = pages.get(key)
    if (index === undefined) {
      const found = await abortable<number>(
        doc.getPageIndex({ num: num as number, gen: gen as number }),
        signal
      ).catch(() => null)
      signal.throwIfAborted()
      // A wrong /Count in the page tree gives pages that do not exist
      index = found === null ? null : await pageOf(found)
      pages.set(key, index)
    }
    return index
  }

  async function targetOf(dest: OutlineItem['dest']): Promise<Target | null> {
    let explicit: unknown = dest
    if (typeof dest === 'string') {
      if (!named.has(dest)) {
        const found = await abortable(doc.getDestination(dest), signal).catch(() => null)
        signal.throwIfAborted()
        named.set(dest, found)
      }
      explicit = named.get(dest)
    }
    if (!Array.isArray(explicit)) return null
    const part = await pageOf(explicit[0])
    if (part === null) return null
    return { part, place: `${part} ${JSON.stringify(explicit.slice(1))}` }
  }

  const targets: (Target | null)[] = []
  for (const [index, { dest }] of bookmarks.entries()) {
    if (index % SLICE === 0) {
      await yieldToApp()
      signal.throwIfAborted()
    }
    targets.push(await targetOf(dest))
  }

  // Backwards, so that the first child in reading order wins
  const fromChild: (Target | null)[] = []
  for (let index = bookmarks.length - 1; index >= 0; index--) {
    targets[index] ??= fromChild[index] ?? null
    const { parent } = bookmarks[index]
    if (parent !== null && targets[index]) fromChild[parent] = targets[index]
  }

  const entries: LiteratureTocEntry[] = []
  const places = new Set<string>()
  const dropped = (index: number): boolean => bookmarks[index].title === '' || !targets[index]
  const levels = promotedLevels(bookmarks.map(({ level }, i) => ({ level, dropped: dropped(i) })))
  for (const [index, { title }] of bookmarks.entries()) {
    const target = targets[index]
    if (dropped(index) || !target) continue
    places.add(target.place)
    entries.push({ level: levels[index], title, part: target.part, para: 0 })
  }
  return places.size < 2 ? [] : entries
}
