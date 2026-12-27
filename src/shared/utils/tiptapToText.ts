/**
 * Plain-text rendering of a TipTap transcript document — the one walker
 * behind every text output: clipboard export (`serializeDocument`), LLM input
 * (`tiptapToPlainText`) and, per paragraph, the editor's Cmd+C
 * (`serializeClipboardText`, plus per node the visible text of the HTML
 * flavor via `clipboardNodeText`). Node formats live only here, so the outputs
 * cannot drift apart again (PR #134: chips rendered as '' in one of them).
 *
 * Tolerant against unvalidated JSON (persisted documents, `editor.getJSON()`):
 * never throws; missing text counts as '', chips without type/number and
 * meta nodes without label/formatted are dropped, `content` that is not an
 * array counts as empty, unknown nodes contribute the text of their children
 * (nested blocks keep their paragraphs; a hardBreak vanishes unless the
 * `hardBreak` option says what it becomes).
 */
import type { PlaceholderType } from '../types'
import type { SpeakerNames } from '../types/Speakers'
import { formatPlaceholderToken } from './formatPlaceholderToken'
import { resolveSpeakerName } from './speakerNames'

export interface TipTapTextOptions {
  /** Speaker labels as `[Person A]:` — otherwise dropped. */
  includeSpeakers: boolean
  /** Timestamps as `[HH:MM:SS]` — otherwise dropped. */
  includeTimestamps: boolean
  /**
   * true: trim every paragraph and drop empty ones (dense LLM input; the trim
   * also removes the ' ' spacers tiptap-builder puts around speaker/timestamp
   * nodes). false: paragraphs verbatim, blank lines kept, only the ends of the
   * whole text trimmed (export — mirrors the editor layout).
   */
  compact: boolean
  /**
   * Issue #203 — what a placeholder chip contributes. 'token' (default):
   * `[PERSON 1]`, the only form that may reach LLM input or the pseudonymized
   * clipboard. 'original': the clear name the chip replaces (Klartext view);
   * a chip without a stored original falls back to its token (AK 6).
   */
  chips?: 'token' | 'original'
  /** Names of assigned speakers (#257); the others keep their stored label. */
  speakerNames?: SpeakerNames
  /** What a hardBreak becomes; default '' (the surrounding words run together). */
  hardBreak?: string
}

interface JsonNode {
  type?: unknown
  text?: unknown
  attrs?: unknown
  content?: unknown
}

function asNode(value: unknown): JsonNode | null {
  return typeof value === 'object' && value !== null ? (value as JsonNode) : null
}

function childrenOf(node: JsonNode): unknown[] {
  return Array.isArray(node.content) ? node.content : []
}

function walk(value: unknown, into: string[], options: TipTapTextOptions): void {
  const node = asNode(value)
  if (!node) return
  const attrs = (asNode(node.attrs) ?? {}) as Record<string, unknown>

  switch (node.type) {
    case 'text':
      into.push(typeof node.text === 'string' ? node.text : '')
      return
    case 'placeholderChip':
      if (
        options.chips === 'original' &&
        typeof attrs.original === 'string' &&
        attrs.original.length > 0
      ) {
        into.push(attrs.original)
        return
      }
      // `!= null`: persistiertes JSON kennt kein undefined, wohl aber null.
      if (attrs.type != null && attrs.number != null) {
        into.push(
          formatPlaceholderToken({
            type: attrs.type as PlaceholderType,
            number: attrs.number as number
          })
        )
      }
      return
    case 'speakerLabel':
      if (options.includeSpeakers && attrs.label != null) {
        const name = resolveSpeakerName(attrs.speaker, String(attrs.label), options.speakerNames)
        into.push(`[${name}]:`)
      }
      return
    case 'timestamp':
      if (options.includeTimestamps && attrs.formatted != null) into.push(`[${attrs.formatted}]`)
      return
    case 'hardBreak':
      into.push(options.hardBreak ?? '')
      return
    case 'paragraph':
      into.push(tiptapParagraphToText(node, options))
      return
    default:
      for (const child of childrenOf(node)) walk(child, into, options)
  }
}

/** Text of a single node of any type — e.g. one chip, speaker label or timestamp. */
export function tiptapNodeToText(node: unknown, options: TipTapTextOptions): string {
  const buf: string[] = []
  walk(node, buf, options)
  return buf.join('')
}

/** Text of a single paragraph node (trimmed only when `compact`). */
export function tiptapParagraphToText(paragraph: unknown, options: TipTapTextOptions): string {
  const node = asNode(paragraph)
  const buf: string[] = []
  for (const child of node ? childrenOf(node) : []) walk(child, buf, options)
  const text = buf.join('')
  return options.compact ? text.trim() : text
}

/** Text of a whole document, one line per paragraph. */
export function tiptapToText(doc: unknown, options: TipTapTextOptions): string {
  const lines: string[] = []
  walk(doc, lines, options)
  return options.compact
    ? lines.filter((line) => line.length > 0).join('\n')
    : lines.join('\n').trim()
}
