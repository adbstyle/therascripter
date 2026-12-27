import { cleanLiteratureText } from '../../../../shared/utils/literatureText'
import { LiteratureFileError } from '../types'
import { parseXhtml } from './epubXml'
import { MAX_BLOCKS, MAX_TEXT_CHARS } from './limits'

/** The text of one content document, as paragraphs. */

export interface EpubContent {
  /** Cleaned and not empty; joined with `\n` they are the text of the part. */
  blocks: string[]
  /** Block in which each `id` stands; `blocks.length` behind the last one. */
  anchors: Map<string, number>
  hasImage: boolean
}

/** What may still be extracted, shared by the documents it is passed to. */
export interface TextBudget {
  chars: number
  blocks: number
}

export const textBudget = (): TextBudget => ({ chars: MAX_TEXT_CHARS, blocks: MAX_BLOCKS })

export const isExhausted = ({ chars, blocks }: TextBudget): boolean => chars < 0 || blocks < 0

/** A new paragraph begins and ends with these elements. */
const BLOCKS = new Set(
  (
    'address article aside blockquote body br caption center dd details dialog dir div dl dt ' +
    'fieldset figcaption figure footer foreignobject h1 h2 h3 h4 h5 h6 header hgroup hr li main ' +
    'menu nav ol p pre section summary table tbody text tfoot thead tr ul'
  ).split(' ')
)
const CELLS = new Set(['td', 'th'])
/** Nothing inside these belongs to the text of the book. */
const SKIPPED = new Set(
  (
    'head title desc metadata script style template noscript rp rt annotation annotation-xml ' +
    'audio video object iframe'
  ).split(' ')
)
/** Navigation that is shown elsewhere or repeats page numbers. */
const SKIPPED_NAV = ['toc', 'page-list', 'landmarks']

export const tokens = (value: string | undefined): string[] => (value ?? '').split(/\s+/)

function isSkipped(name: string, attributes: Record<string, string>): boolean {
  if (SKIPPED.has(name) || attributes.hidden !== undefined) return true
  const types = tokens(attributes['epub:type'])
  // Printed page numbers: the app shows none.
  if (types.includes('pagebreak') || attributes.role === 'doc-pagebreak') return true
  return name === 'nav' && SKIPPED_NAV.some((type) => types.includes(type))
}

/** Line breaks in the mark-up are white space, not paragraphs. */
export const oneLineText = (raw: string): string =>
  cleanLiteratureText(raw.replace(/[\s\u0085]+/g, ' '))

/** Throws `damaged` when the document has more text than `budget` still allows. */
export async function readContent(
  xhtml: string,
  signal?: AbortSignal,
  budget: TextBudget = textBudget()
): Promise<EpubContent> {
  const blocks: string[] = []
  const anchors = new Map<string, number>()
  let hasImage = false
  let buffer: string[] = []
  let depth = 0
  /** Depth of the outermost skipped element, 0 = none. */
  let skippedAt = 0

  const flush = (): void => {
    if (buffer.length === 0) return
    const block = oneLineText(buffer.join(''))
    buffer = []
    if (block === '') return
    budget.chars -= block.length
    budget.blocks--
    if (isExhausted(budget)) throw new LiteratureFileError('damaged')
    blocks.push(block)
  }

  await parseXhtml(
    xhtml,
    {
      open(name, attributes) {
        depth++
        if (skippedAt === 0 && BLOCKS.has(name)) flush()
        if (CELLS.has(name)) buffer.push(' ')
        const anchor = attributes.id ?? (name === 'a' ? attributes.name : undefined)
        if (anchor && !anchors.has(anchor)) anchors.set(anchor, blocks.length)
        if (skippedAt > 0) return
        if (isSkipped(name, attributes)) skippedAt = depth
        else if (name === 'img' || name === 'image') hasImage = true
      },
      text(text) {
        if (skippedAt === 0) buffer.push(text)
      },
      close(name) {
        if (skippedAt === depth) skippedAt = 0
        else if (skippedAt === 0 && BLOCKS.has(name)) flush()
        depth--
      }
    },
    signal
  )
  flush()
  return { blocks, anchors, hasImage }
}
