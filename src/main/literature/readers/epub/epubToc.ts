import { setImmediate as yieldToApp } from 'timers/promises'
import type { LiteratureTocEntry } from '../../../../shared/types/Literature'
import { MAX_TOC_ENTRIES, promotedLevels, tocTitle } from '../toc'
import { tokens } from './epubContent'
import { parseXhtml, parseXml, resolveHref, type EpubHref } from './epubXml'

/** The table of contents: navigation document of EPUB 3 or NCX of EPUB 2. */

export interface EpubTocLink {
  level: number
  title: string
  /** null for a heading without link. */
  href: EpubHref | null
}

/** The `nav` of type `toc` of the navigation document. */
export async function readNav(
  xhtml: string,
  navPath: string,
  signal?: AbortSignal
): Promise<EpubTocLink[]> {
  const links: EpubTocLink[] = []
  /** Open lists and items; text belongs to an item only while it is on top. */
  const stack: ({ text: string; link: EpubTocLink | null } | 'list')[] = []
  let depth = 0
  /** Depth of the table of contents element, 0 = outside. */
  let navAt = 0
  let level = 0

  await parseXhtml(
    xhtml,
    {
      open(name, attributes) {
        depth++
        if (navAt === 0) {
          const types = [...tokens(attributes['epub:type']), ...tokens(attributes.role)]
          if (name === 'nav' && (types.includes('toc') || types.includes('doc-toc'))) navAt = depth
        } else if (name === 'ol') {
          stack.push('list')
          level++
        } else if (name === 'li' && level > 0) {
          let link: EpubTocLink | null = null
          if (links.length < MAX_TOC_ENTRIES) {
            link = { level, title: '', href: null }
            links.push(link)
          }
          stack.push({ text: '', link })
        } else if (name === 'a' && attributes.href) {
          const item = stack.at(-1)
          if (typeof item === 'object' && item.link) {
            item.link.href ??= resolveHref(navPath, attributes.href)
          }
        }
      },
      text(text) {
        const item = stack.at(-1)
        if (typeof item === 'object') item.text += text
      },
      close(name) {
        if (navAt === depth) {
          navAt = 0
        } else if (navAt > 0 && name === 'ol') {
          stack.pop()
          level--
        } else if (navAt > 0 && name === 'li' && level > 0) {
          const item = stack.pop()
          if (typeof item === 'object' && item.link) item.link.title = tocTitle(item.text)
        }
        depth--
      }
    },
    signal
  )
  return links
}

export async function readNcx(
  xml: string,
  ncxPath: string,
  signal?: AbortSignal
): Promise<EpubTocLink[]> {
  const links: EpubTocLink[] = []
  const points: (EpubTocLink | null)[] = []
  let inLabel = false
  let inText = false
  let text = ''

  await parseXml(
    xml,
    {
      open(name, attributes) {
        const point = points.at(-1)
        if (name === 'navPoint') {
          let link: EpubTocLink | null = null
          if (links.length < MAX_TOC_ENTRIES) {
            link = { level: points.length + 1, title: '', href: null }
            links.push(link)
          }
          points.push(link)
        } else if (name === 'navLabel') {
          inLabel = true
        } else if (name === 'text' && inLabel) {
          inText = true
          text = ''
        } else if (name === 'content' && point && attributes.src) {
          point.href ??= resolveHref(ncxPath, attributes.src)
        }
      },
      text(chunk) {
        if (inText) text += chunk
      },
      close(name) {
        if (name === 'navPoint') {
          points.pop()
        } else if (name === 'navLabel') {
          inLabel = false
        } else if (name === 'text' && inText) {
          inText = false
          const point = points.at(-1)
          if (point) point.title ||= tocTitle(text)
        }
      }
    },
    signal
  )
  return links
}

/** A heading without link takes the target of its first linked child. */
function targetOf(links: EpubTocLink[], index: number): EpubHref | null {
  const { level, href } = links[index]
  if (href) return href
  for (let i = index + 1; i < links.length && links[i].level > level; i++) {
    if (links[i].href) return links[i].href
  }
  return null
}

/**
 * Links become positions in the text. Entries without title or outside the
 * reading order are dropped, their children stay and move up.
 *
 * `anchorsOf` parses a document; it is only asked for documents with anchors.
 */
export async function resolveToc(
  links: EpubTocLink[],
  spine: string[],
  anchorsOf: (part: number) => Promise<{ anchors: Map<string, number>; blocks: string[] } | null>,
  signal?: AbortSignal
): Promise<LiteratureTocEntry[]> {
  const exact = new Map(spine.map((path, part) => [path, part]))
  const ignoringCase = new Map(spine.map((path, part) => [path.toLowerCase(), part]))
  const targets = links.map((link, index) => {
    const href = targetOf(links, index)
    if (!href || link.title === '') return null
    const part = exact.get(href.path) ?? ignoringCase.get(href.path.toLowerCase())
    return part === undefined ? null : { part, fragment: href.fragment }
  })
  const levels = promotedLevels(
    links.map(({ level }, index) => ({ level, dropped: !targets[index] }))
  )
  const found: { entry: LiteratureTocEntry; fragment: string | null }[] = []
  targets.forEach((target, index) => {
    if (!target) return
    const entry = { level: levels[index], title: links[index].title, part: target.part, para: 0 }
    found.push({ entry, fragment: target.fragment })
  })

  const anchored = new Map<number, typeof found>()
  for (const item of found) {
    if (item.fragment === null) continue
    const list = anchored.get(item.entry.part)
    if (list) list.push(item)
    else anchored.set(item.entry.part, [item])
  }
  for (const [part, items] of anchored) {
    await yieldToApp()
    signal?.throwIfAborted()
    const content = await anchorsOf(part)
    if (!content) continue
    for (const { entry, fragment } of items) {
      const block = content.anchors.get(fragment as string) ?? 0
      entry.para = Math.max(0, Math.min(block, content.blocks.length - 1))
    }
  }
  return found.map((item) => item.entry)
}
