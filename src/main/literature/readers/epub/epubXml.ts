import { posix } from 'path'
import { setImmediate as yieldToApp } from 'timers/promises'
import { Parser, type ParserOptions } from 'htmlparser2'
import { LiteratureFileError } from '../types'
import { MAX_DEPTH, MAX_END_TAG_WORK, PARSER_SLICE_CHARS } from './limits'

/**
 * Parsing the documents of an EPUB. `htmlparser2` does not process DTDs, so
 * there is no entity expansion and nothing external is ever loaded.
 */

export interface MarkupHandler {
  /** `name` is without namespace prefix; attribute names are as parsed. */
  open?(name: string, attributes: Record<string, string>): void
  text?(text: string): void
  close?(name: string): void
}

const localName = (name: string): string => name.slice(name.indexOf(':') + 1)

function endTags(markup: string): number {
  let count = 0
  for (let at = markup.indexOf('</'); at >= 0; at = markup.indexOf('</', at + 2)) count++
  return count
}

async function parse(
  markup: string,
  handler: MarkupHandler,
  options: ParserOptions,
  signal: AbortSignal | undefined
): Promise<void> {
  let depth = 0
  let peak = 0
  let work = 0
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (++depth > MAX_DEPTH) throw new LiteratureFileError('damaged')
        peak = Math.max(peak, depth)
        handler.open?.(localName(name), attributes)
      },
      ontext(text) {
        handler.text?.(text)
      },
      onclosetag(name) {
        depth--
        handler.close?.(localName(name))
      }
    },
    options
  )
  signal?.throwIfAborted()
  for (let start = 0; start < markup.length; start += PARSER_SLICE_CHARS) {
    if (start > 0) {
      await yieldToApp()
      signal?.throwIfAborted()
    }
    const slice = markup.slice(start, start + PARSER_SLICE_CHARS)
    parser.write(slice)
    work += endTags(slice) * peak
    if (work > MAX_END_TAG_WORK) throw new LiteratureFileError('damaged')
    peak = depth
  }
  parser.end()
}

/** Container, package document, NCX and encryption description. */
export function parseXml(
  markup: string,
  handler: MarkupHandler,
  signal?: AbortSignal
): Promise<void> {
  return parse(markup, handler, { xmlMode: true }, signal)
}

/** Content documents, read with the tolerant HTML rules (`&nbsp;`, faulty mark-up). */
export function parseXhtml(
  markup: string,
  handler: MarkupHandler,
  signal?: AbortSignal
): Promise<void> {
  const options = { xmlMode: false, recognizeSelfClosing: true, recognizeCDATA: true }
  return parse(markup, handler, options, signal)
}

const DECLARED_ENCODING = /^\s*<\?xml[^>]*?encoding\s*=\s*["']([\w.:-]+)["']/i

function encodingOf(data: Buffer): string {
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) return 'utf-8'
  if (data[0] === 0xff && data[1] === 0xfe) return 'utf-16le'
  if (data[0] === 0xfe && data[1] === 0xff) return 'utf-16be'
  if (data[0] === 0x3c && data[1] === 0) return 'utf-16le'
  if (data[0] === 0 && data[1] === 0x3c) return 'utf-16be'
  const declared = DECLARED_ENCODING.exec(data.toString('latin1', 0, 256))?.[1]
  // A declaration readable byte by byte cannot be UTF-16.
  return declared && !/^utf-?16/i.test(declared) ? declared : 'utf-8'
}

export function decodeText(data: Buffer): string {
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(encodingOf(data))
  } catch {
    decoder = new TextDecoder()
  }
  return decoder.decode(data)
}

export interface EpubHref {
  /** Name of the entry in the archive. */
  path: string
  fragment: string | null
}

function percentDecoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * The target of a link in the document `base`. null for links with a scheme,
 * absolute paths and paths that leave the archive.
 */
export function resolveHref(base: string, href: string): EpubHref | null {
  const value = href.trim()
  if (!value || value.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(value)) return null
  const hash = value.indexOf('#')
  const file = (hash < 0 ? value : value.slice(0, hash)).split('?')[0]
  const fragment = hash < 0 ? '' : value.slice(hash + 1)
  const path =
    file === '' ? base : posix.join(posix.dirname(base), percentDecoded(file)).normalize('NFC')
  if (path === '.' || path === '..' || path.startsWith('../') || path.startsWith('/')) return null
  return { path, fragment: fragment ? percentDecoded(fragment) : null }
}
