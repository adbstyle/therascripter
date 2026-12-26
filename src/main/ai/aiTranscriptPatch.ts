import type { TipTapDocument, TipTapInlineNode } from '../../shared/types/TipTapDocument'
import {
  tiptapNodeToText,
  tiptapToText,
  type TipTapTextOptions
} from '../../shared/utils/tiptapToText'
import { rearranges } from './aiFieldRestore'
import { cleanText, staysRedacted, TYPE_PATTERN, type Redactor, type Traced } from './aiRedaction'

/**
 * Korrekturen einer KI-Anwendung am Transkript (#263). Gesucht wird in genau
 * dem Text, den sie liest; geändert werden nur Zeichen in Textknoten des
 * gespeicherten Dokuments. Chips samt `original`, Sprecher, Zeitmarken,
 * Absätze und Umbrüche bleiben, wie sie sind. Alles oder nichts. Rein.
 */

/** Das Transkript, wie die KI-Anwendung es liest und wie es beim Ändern geprüft wird. */
export const TRANSCRIPT_TEXT: TipTapTextOptions = {
  includeSpeakers: true,
  includeTimestamps: false,
  compact: true,
  hardBreak: '\n'
}

export interface Correction {
  alt: string
  neu: string
}

export type PatchProblem =
  | 'text-not-found'
  | 'ambiguous'
  | 'overlap'
  | 'structure'
  | 'protected'
  | 'not-editable'
  | 'placeholder'

export type PatchResult =
  | { ok: true; changed: number; document: TipTapDocument }
  | { ok: false; problem: PatchProblem; index: number | null }

const LINE_BREAK = '\\r\\n|[\\n\\r\\v\\f\\u0085\\u2028\\u2029]'
/** Feste Teile: müssen in `neu` gleich und in derselben Reihenfolge stehen wie in `alt`. */
const STRUCTURE = new RegExp(
  `${LINE_BREAK}` +
    '|\\[[^[\\]\\n]{1,60}\\]:' + // Sprecher
    `|\\[(?:${TYPE_PATTERN})(?: \\d+)?\\]` + // Platzhalter
    '|\\[\\d{1,2}:\\d{2}(?::\\d{2})?\\]', // Zeitmarke
  'giu'
)
const LINES = new RegExp(LINE_BREAK, 'u')
const SPEAKER_AT_START = /^\[[^[\]\n]{1,60}\]:/u
const SPEAKER_PREFIX = /^\s*\[[^[\]\n]{1,60}\]:/u

interface Change {
  /** Bereich [a, b), zuerst im geschwärzten Text, dann in der Quelle. */
  a: number
  b: number
  text: string
  index: number
}

/** Ein Kind eines Absatzes mit seinem Anteil am Text. */
interface Leaf {
  content: TipTapInlineNode[]
  node: TipTapInlineNode
  from: number
  to: number
  /** Vorne abgeschnittene Zeichen. */
  cut: number
  isText: boolean
}

class Rejected extends Error {
  constructor(
    readonly problem: PatchProblem,
    readonly index: number | null = null
  ) {
    super(problem)
  }
}

/** Der Text wie `tiptapToText(…, TRANSCRIPT_TEXT)`, mit der Lage jedes Knotens. */
function flatten(document: TipTapDocument): { source: string; leaves: Leaf[] } {
  const leaves: Leaf[] = []
  let source = ''
  for (const paragraph of document.content) {
    const content = paragraph.content ?? []
    if (paragraph.type !== 'paragraph' || content.some((child) => 'content' in child)) {
      throw new Rejected('not-editable')
    }
    const texts = content.map((node) => tiptapNodeToText(node, TRANSCRIPT_TEXT))
    const joined = texts.join('')
    const trimmed = joined.trim()
    if (!trimmed) continue
    if (source) source += '\n'
    const base = source.length
    const leading = joined.length - joined.trimStart().length
    let offset = 0
    content.forEach((node, i) => {
      const from = Math.max(0, offset - leading)
      const to = Math.min(trimmed.length, offset + texts[i].length - leading)
      if (to > from) {
        const cut = Math.max(0, leading - offset)
        const isText = node.type === 'text'
        leaves.push({ content, node, from: base + from, to: base + to, cut, isText })
      }
      offset += texts[i].length
    })
    source += trimmed
  }
  return { source, leaves }
}

function split(text: string): { fixed: string[]; gaps: { at: number; text: string }[] } {
  const fixed: string[] = []
  const gaps: { at: number; text: string }[] = []
  let at = 0
  for (const match of text.matchAll(STRUCTURE)) {
    gaps.push({ at, text: text.slice(at, match.index) })
    fixed.push(match[0])
    at = match.index + match[0].length
  }
  gaps.push({ at, text: text.slice(at) })
  return { fixed, gaps }
}

const sameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i])

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** Was sich zwischen zwei Texten ohne feste Teile unterscheidet; null: nichts. */
function difference(before: string, after: string): { a: number; b: number; text: string } | null {
  if (before === after) return null
  const limit = Math.min(before.length, after.length)
  let prefix = 0
  while (prefix < limit && before[prefix] === after[prefix]) prefix++
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix--
  let suffix = 0
  while (
    suffix < limit - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++
  }
  if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix--
  return {
    a: prefix,
    b: before.length - suffix,
    text: after.slice(prefix, after.length - suffix)
  }
}

/** So wird Text der KI-Anwendung verglichen und gespeichert. */
export const normalizeLines = (text: string): string => cleanText(text).replace(/\r\n/g, '\n')

/** Änderungen im geschwärzten Text, je Korrektur gegen denselben Ausgangstext. */
function locate(text: string, corrections: Correction[]): { changes: Change[]; changed: number } {
  const found: { from: number; to: number }[] = []
  const changes: Change[] = []
  let changed = 0
  corrections.forEach((correction, index) => {
    const alt = normalizeLines(correction.alt)
    const neu = normalizeLines(correction.neu)
    const at = alt ? text.indexOf(alt) : -1
    if (at < 0) throw new Rejected('text-not-found', index)
    if (text.indexOf(alt, at + 1) >= 0) throw new Rejected('ambiguous', index)
    if (found.some((other) => at < other.to && other.from < at + alt.length)) {
      throw new Rejected('overlap', index)
    }
    found.push({ from: at, to: at + alt.length })
    const before = split(alt)
    const after = split(neu)
    if (!sameList(before.fixed, after.fixed)) throw new Rejected('structure', index)
    let count = 0
    before.gaps.forEach((gap, i) => {
      const change = difference(gap.text, after.gaps[i].text)
      if (!change) return
      const base = at + gap.at
      changes.push({ a: base + change.a, b: base + change.b, text: change.text, index })
      count++
    })
    if (count > 0) changed++
  })
  return { changes: changes.sort((x, y) => x.a - y.a || x.b - y.b), changed }
}

function applyChanges(text: string, changes: Change[]): string {
  let result = ''
  let at = 0
  for (const change of changes) {
    result += text.slice(at, change.a) + change.text
    at = change.b
  }
  return result + text.slice(at)
}

/** Fängt, was erst durch die Nachbarzeichen entsteht oder eine Zeile leert. */
function checkStructure(before: string, after: string): void {
  if (!sameList(split(before).fixed, split(after).fixed)) throw new Rejected('structure')
  const lines = after.split(LINES)
  const hasText = (line: string): boolean => line.replace(SPEAKER_PREFIX, '').trim() !== ''
  before.split(LINES).forEach((line, i) => {
    if (
      hasText(line) !== hasText(lines[i]) ||
      (SPEAKER_AT_START.test(line) && !SPEAKER_AT_START.test(lines[i]))
    ) {
      throw new Rejected('structure')
    }
  })
}

/** Vom geschwärzten Text auf die Quelle zurückrechnen. */
function toSource(traced: Traced, change: Change): Change {
  const { text, start, end, locked } = traced
  let { a, b } = change
  // Zeichen, die sich eine Quelle teilen (Ligatur), gehören zusammen
  while (a > 0 && a < text.length && start[a] < end[a - 1]) a--
  while (b < text.length && b > 0 && start[b] < end[b - 1]) b++
  const written = text.slice(a, change.a) + change.text + text.slice(change.b, b)
  if (a === b) {
    const position = a === 0 || text[a - 1] === '\n' ? start[a] : end[a - 1]
    return { a: position, b: position, text: written, index: change.index }
  }
  for (let i = a; i < b; i++) {
    if (locked[i] || (i > a && start[i] > end[i - 1])) {
      throw new Rejected('protected', change.index)
    }
  }
  return { a: start[a], b: end[b - 1], text: written, index: change.index }
}

/** Wo die geschwärzten Wortlaute nach den Änderungen in der Quelle stehen. */
function redactedSpans(traced: Traced, changes: Change[]): [number, number][] {
  const spans: [number, number][] = []
  traced.locked.forEach((isLocked, i) => {
    if (!isLocked) return
    const from = traced.start[i]
    const to = traced.end[i]
    // Alle Zeichen eines Ersatzes teilen sich eine Quelle: ein Bereich genügt
    if (traced.locked[i - 1] && traced.start[i - 1] === from && traced.end[i - 1] === to) return
    const shift = changes.reduce(
      (sum, change) => (change.b <= from ? sum + change.text.length - (change.b - change.a) : sum),
      0
    )
    spans.push([from + shift, to + shift])
  })
  return spans
}

/** Die Textknoten, die [a, b) vollständig abdecken. */
function covering(leaves: Leaf[], change: Change): Leaf[] {
  const hit = leaves.filter((leaf) => leaf.from < change.b && leaf.to > change.a)
  const covered = hit.reduce(
    (sum, leaf) => sum + Math.min(leaf.to, change.b) - Math.max(leaf.from, change.a),
    0
  )
  if (
    covered !== change.b - change.a ||
    hit.some((leaf) => !leaf.isText || leaf.content !== hit[0].content)
  ) {
    throw new Rejected('protected', change.index)
  }
  return hit
}

function splice(leaf: Leaf, from: number, to: number, text: string): void {
  if (leaf.node.type !== 'text') return
  const offset = leaf.cut - leaf.from
  const old = leaf.node.text
  leaf.node.text = old.slice(0, offset + from) + text + old.slice(offset + to)
}

function insert(leaves: Leaf[], change: Change): void {
  const at = change.a
  const textLeaf =
    leaves.find((leaf) => leaf.isText && leaf.from < at && at <= leaf.to) ??
    leaves.find((leaf) => leaf.isText && leaf.from === at)
  if (textLeaf) return splice(textLeaf, at, at, change.text)
  const before = leaves.find((leaf) => leaf.to === at)
  const neighbor = before ?? leaves.find((leaf) => leaf.from === at)
  if (!neighbor) throw new Rejected('protected', change.index)
  const index = neighbor.content.indexOf(neighbor.node) + (before ? 1 : 0)
  neighbor.content.splice(index, 0, { type: 'text', text: change.text })
}

/** Von hinten nach vorn: frühere Stellen bleiben dabei gültig. */
function apply(leaves: Leaf[], changes: Change[]): void {
  const emptied: Leaf[] = []
  for (const change of [...changes].reverse()) {
    if (change.a === change.b) {
      insert(leaves, change)
      continue
    }
    // Über mehrere Knoten: der neue Text kommt in den ersten, mit dessen Auszeichnung
    covering(leaves, change).forEach((leaf, i) => {
      splice(
        leaf,
        Math.max(leaf.from, change.a),
        Math.min(leaf.to, change.b),
        i === 0 ? change.text : ''
      )
      emptied.push(leaf)
    })
  }
  // ProseMirror lädt keine leeren Textknoten
  for (const { content, node } of emptied) {
    const index = content.indexOf(node)
    if (node.type === 'text' && node.text === '' && index >= 0) content.splice(index, 1)
  }
}

const withoutText = (document: TipTapDocument): string =>
  JSON.stringify(document, (key, value) =>
    key === 'content' && Array.isArray(value)
      ? value.filter((child: { type?: string }) => child.type !== 'text')
      : value
  )

const trimLines = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .join('\n')

export function patchTranscript(
  document: TipTapDocument,
  redact: Redactor,
  corrections: Correction[]
): PatchResult {
  try {
    const copy = structuredClone(document)
    const { source, leaves } = flatten(copy)
    if (source !== tiptapToText(document, TRANSCRIPT_TEXT)) throw new Rejected('not-editable')
    const traced = redact.trace(source)
    if (traced.text !== redact(source)) throw new Rejected('not-editable')

    const { changes, changed } = locate(traced.text, corrections)
    if (changed === 0) return { ok: true, changed: 0, document }
    const wanted = applyChanges(traced.text, changes)
    checkStructure(traced.text, wanted)
    if (rearranges(traced, wanted)) throw new Rejected('placeholder')

    const mapped = changes
      .map((change) => toSource(traced, change))
      .sort((x, y) => x.a - y.a || x.b - y.b)
    mapped.forEach((change, i) => {
      if (i > 0 && change.a < mapped[i - 1].b) throw new Rejected('overlap', change.index)
    })
    const written = applyChanges(source, mapped)
    if (!staysRedacted(redact, written, redactedSpans(traced, mapped))) {
      throw new Rejected('protected')
    }
    apply(leaves, mapped)

    // Schlusskontrolle: ausser Textknoten unverändert, der Text wie verlangt
    if (
      withoutText(copy) !== withoutText(document) ||
      trimLines(tiptapToText(copy, TRANSCRIPT_TEXT)) !== trimLines(written)
    ) {
      console.error('[AI] Schlusskontrolle der Korrektur nicht bestanden')
      throw new Rejected('not-editable')
    }
    return { ok: true, changed, document: copy }
  } catch (error) {
    if (!(error instanceof Rejected)) throw error
    return { ok: false, problem: error.problem, index: error.index }
  }
}
