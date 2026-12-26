import type { PlaceholderType } from '../../shared/types'
import type { BlocklistEntry } from '../../shared/types/NerTypes'
import {
  normalizeSearchText,
  normalizeWithMap,
  originalEnd
} from '../../shared/utils/search-normalize'
import { escapeRegExp } from '../../shared/utils/escapeRegExp'
import { PLACEHOLDER_TYPES } from '../../shared/utils/speakerRoles'

/**
 * Schwärzung für Antworten an KI-Anwendungen (#261 PC 1): Alles, was in einem
 * Eintrag durch einen Platzhalter ersetzt ist, und jeder Begriff der Sperrliste
 * wird auch dort ersetzt, wo es als Klartext wiederkommt (Zusammenfassung, Wiederholung im Transkript).
 * Ein Begriff zählt auch, wenn ein Teil davon schon als Platzhalter dasteht. Im Zweifel mehr schwärzen.
 * Rein: keine Datenbank, keine Dateien.
 */

export interface RedactionSource {
  document: unknown
  entityMap: Record<string, unknown>
  /** Titel- und Zusammenfassungs-Snapshot: Token → Original. */
  snapshots: Record<string, unknown>[]
  blocklist: Pick<BlocklistEntry, 'term' | 'placeholderType'>[]
  /** false: Ersatz immer ohne Nummer, die Quelle umfasst mehrere Einträge (#265). */
  numbered?: boolean
}

export const TYPE_PATTERN = Object.keys(PLACEHOLDER_TYPES).join('|')

/** Ränge: je kleiner, desto verlässlicher die Zuordnung zu einem Platzhalter. */
const CHIP = 1
const ORIGINAL = 2
const BLOCKLIST = 3
const NAME_PART = 4

interface Term {
  rank: number
  type: PlaceholderType
  /** Nur Rang 1: das Token mit Nummer, null wenn mehrdeutig. */
  token: string | null
}

/** Wörter, die allein nie als Namensteil zählen. */
const NOT_A_NAME = new Set(
  [
    'Frau',
    'Herr',
    'Herrn',
    'Fräulein',
    'Doktor',
    'Professor',
    'Prof',
    'Med',
    'Lic',
    'Phil',
    'Dipl',
    'Familie',
    'Mutter',
    'Vater',
    'Mama',
    'Papa',
    'Tante',
    'Onkel',
    'Oma',
    'Opa',
    'Bruder',
    'Schwester',
    'Von',
    'Van',
    'Der',
    'Die',
    'Das',
    'Den',
    'Und',
    'Dr',
    'St',
    'Jr',
    'Sr',
    'Mr',
    'Ms',
    'De',
    'Da',
    'Di',
    'Du',
    'Le',
    'La',
    'El',
    'Al',
    'Zu',
    'Am',
    'Im'
  ].map(normalizeSearchText)
)

/** Ohne Breite, Richtungszeichen und weiches Trennzeichen: sie zerteilten Namen unsichtbar. */
const INVISIBLE_CHARS = '\\u00AD\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF'
const INVISIBLE = new RegExp(`[${INVISIBLE_CHARS}]`, 'g')
/** Ein Zeichen samt Kombinationszeichen und Unsichtbarem danach. */
const CLUSTER = new RegExp(`\\P{M}[\\p{M}${INVISIBLE_CHARS}]*`, 'gu')
const LIGATURES = /[\uFB00-\uFB06]/g

export function cleanText(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .replace(LIGATURES, (ligature) => ligature.normalize('NFKC'))
    .normalize('NFC')
}

/** Apostroph-Varianten zählen beim Vergleich als einer; die Länge bleibt gleich. */
const APOSTROPHES = /[\u2018\u2019\u02BC\u2032\u00B4\u0060\uFF07]/g

export function foldApostrophes(text: string): string {
  return text.replace(APOSTROPHES, "'")
}

/** Eingefügt aus einer anderen Sitzung: Sicht-Zeile (in Klartext mit Patientennamen). */
const SCOPE_NOTE =
  /Sprechernamen aus der Sicht (?:von «Patientendossier[^»]*»|eines von \d+ Patientendossiers)\.\n?/g
/** Eingefügt aus einer anderen Sitzung: `[Mutter 2]:`. */
const PASTED_SPEAKER = new RegExp(
  `\\[(?!(?:${TYPE_PATTERN}) \\d)[^[\\]\\n]{1,60} \\d{1,4}\\]:`,
  'g'
)
/**
 * Bleibt unberührt; absichtlich eng, `[MÜLLER 1]` wird geprüft. Sprecher-Labels
 * auch ohne Klammer (Legende, Zusammenfassung), sonst träfe die Initiale «B.» das
 * «B» in «Person B». Mit Punkt («Person B.») wird geprüft.
 */
const PROTECTED = new RegExp(
  `(\\[(?:${TYPE_PATTERN})(?: \\d{1,4})?\\]|\\[Person [A-Z]{1,2}\\]:|` +
    `(?<![\\p{L}\\p{N}])Person [A-Z]{1,2}(?![\\p{L}\\p{N}.]))`,
  'u'
)

const SEPARATORS = '[\\s_\\-\\u2010-\\u2015]+'
const SEPARATOR_RUN = new RegExp(SEPARATORS, 'g')

function keyOf(term: string): string {
  return normalizeSearchText(foldApostrophes(cleanText(term)))
    .replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '')
    .replace(SEPARATOR_RUN, ' ')
}

function isType(value: unknown): value is PlaceholderType {
  return typeof value === 'string' && Object.hasOwn(PLACEHOLDER_TYPES, value)
}

function typeOfToken(token: unknown): PlaceholderType {
  const type =
    typeof token === 'string' ? /^\[([A-ZÄÖÜ]+) \d+\](?:#\d+)?$/.exec(token)?.[1] : undefined
  return isType(type) ? type : 'SONSTIGES'
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/** Attribute aller Platzhalter-Chips des Dokuments. */
function chipsOf(node: unknown, into: Record<string, unknown>[] = []): Record<string, unknown>[] {
  const { type, attrs, content } = record(node)
  if (type === 'placeholderChip') into.push(record(attrs))
  if (Array.isArray(content)) for (const child of content) chipsOf(child, into)
  return into
}

function collectTerms(source: RedactionSource): Map<string, Term> {
  const terms = new Map<string, Term>()
  const personNames: string[] = []

  const add = (
    original: unknown,
    rank: number,
    type: PlaceholderType,
    token: string | null = null
  ): void => {
    if (typeof original !== 'string') return
    const key = keyOf(original)
    if (!key) return
    if (type === 'PERSON' && rank <= ORIGINAL) personNames.push(cleanText(original))
    if (source.numbered === false) token = null
    const known = terms.get(key)
    if (!known || rank < known.rank) {
      terms.set(key, { rank, type, token })
    } else if (rank === known.rank) {
      if (known.type !== type) known.type = 'SONSTIGES'
      if (known.token !== token) known.token = null
    }
  }

  for (const attrs of chipsOf(source.document)) {
    const entry = record(
      typeof attrs.entityId === 'string' && Object.hasOwn(source.entityMap, attrs.entityId)
        ? source.entityMap[attrs.entityId]
        : null
    )
    const numbered = isType(attrs.type) && typeof attrs.number === 'number'
    const type = isType(attrs.type) ? attrs.type : typeOfToken(entry.placeholder)
    const token = numbered ? `[${attrs.type} ${attrs.number}]` : null
    for (const original of [attrs.original, entry.original]) {
      add(original, numbered ? CHIP : ORIGINAL, type, token)
    }
  }
  for (const value of Object.values(source.entityMap)) {
    const entry = record(value)
    add(entry.original, ORIGINAL, isType(entry.type) ? entry.type : typeOfToken(entry.placeholder))
  }
  for (const snapshot of source.snapshots) {
    for (const [token, original] of Object.entries(snapshot)) {
      add(original, ORIGINAL, typeOfToken(token))
    }
  }
  for (const entry of source.blocklist) add(entry.term, BLOCKLIST, entry.placeholderType)

  const addNamePart = (part: string): void => {
    if (!NOT_A_NAME.has(normalizeSearchText(part))) add(part, NAME_PART, 'PERSON')
  }
  for (const name of personNames) {
    const words = foldApostrophes(name)
      .split(/[^\p{L}\p{M}]+/u)
      .filter(Boolean)
    const parts =
      words.length < 2 ? [] : words.filter((word) => word.length >= 2 && /^\p{Lu}/u.test(word))
    parts.forEach(addNamePart)
    // Steht ein Name nur im Genitiv da («Annas»), gilt auch die Grundform
    for (const candidate of [name.replace(/[^\p{L}\p{M}]+$/u, ''), ...parts]) {
      const stem = /^(.{3,})s$/su.exec(candidate)?.[1]
      if (stem) addNamePart(stem)
    }
  }
  return terms
}

/** Was nach einem Schlüssel stehen darf: keine weitere Ziffer, Wortgrenze, Genitiv. */
function ending(key: string): string {
  if (/\p{N}$/u.test(key)) return '(?!\\p{N})'
  if (key.length < 3) return '(?![\\p{L}\\p{M}])'
  return '(?=(?:e?s)?(?![\\p{L}\\p{M}]))'
}

/**
 * Der Treffer steht im Lookahead, damit auch überlappende Funde sichtbar werden.
 * Anfang und Endung stehen einmal pro Muster: Unicode-Klassen an jedem Begriff
 * machten das Übersetzen bei 1'000 Begriffen rund 40-mal langsamer (#262).
 */
function patterns(keys: string[]): RegExp[] {
  const groups = new Map<string, { before: string; after: string; bodies: string[] }>()
  for (const key of [...keys].sort((a, b) => b.length - a.length)) {
    const before = /^\p{N}/u.test(key) ? '(?<!\\p{N})' : '(?<![\\p{L}\\p{M}])'
    const after = ending(key)
    const group = groups.get(before + after) ?? { before, after, bodies: [] }
    group.bodies.push(key.split(' ').map(escapeRegExp).join(SEPARATORS))
    groups.set(before + after, group)
  }
  return [...groups.values()].map(
    ({ before, after, bodies }) =>
      new RegExp(`${before}(?=((?:${bodies.join('|')})${after}))`, 'gu')
  )
}

/**
 * E-Mail- und Web-Adressen: dort stehen Namen klein geschrieben. Die E-Mail setzt
 * nur am Anfang einer Zeichenfolge an, sonst bräuchten lange Folgen quadratisch Zeit.
 */
const ADDRESS = /(?<![^\s<>()])[^\s<>()]{0,254}@[^\s<>()]+|(?:https?:\/\/|www\.)[^\s<>()]+/giu

/** Höchstens so viele Belegungen nahe beieinander liegender Platzhalter. */
const MAX_COMBINATIONS = 256

/** Wofür die Platzhalter mit Nummer stehen können: Token → Wortlaute. */
function collectOriginals(source: RedactionSource): Map<string, string[]> {
  const originals = new Map<string, Set<string>>()
  const add = (token: unknown, original: unknown): void => {
    if (typeof token !== 'string' || typeof original !== 'string') return
    const key = token.replace(/#\d+$/, '')
    const text = cleanText(original)
    if (text) originals.set(key, (originals.get(key) ?? new Set()).add(text))
  }
  for (const attrs of chipsOf(source.document)) {
    if (typeof attrs.number !== 'number') continue
    const token = `[${attrs.type} ${attrs.number}]`
    add(token, attrs.original)
    if (typeof attrs.entityId === 'string' && Object.hasOwn(source.entityMap, attrs.entityId)) {
      add(token, record(source.entityMap[attrs.entityId]).original)
    }
  }
  for (const value of Object.values(source.entityMap)) {
    const entry = record(value)
    add(entry.placeholder, entry.original)
  }
  for (const snapshot of source.snapshots) {
    for (const [token, original] of Object.entries(snapshot)) add(token, original)
  }
  return new Map([...originals].map(([token, texts]) => [token, [...texts]]))
}

/** Alle Belegungen; sind es zu viele, je Platzhalter der Reihe nach die n-te. */
function combinations(choices: string[][]): string[][] {
  const count = choices.reduce((product, list) => product * list.length, 1)
  if (count > MAX_COMBINATIONS) {
    const longest = Math.max(...choices.map((list) => list.length))
    return Array.from({ length: longest }, (_, n) =>
      choices.map((list) => list[Math.min(n, list.length - 1)])
    )
  }
  return choices.reduce<string[][]>(
    (result, list) => result.flatMap((head) => list.map((value) => [...head, value])),
    [[]]
  )
}

/** Ersatz eines Bereichs; Listen sind aufsteigend und überschneidungsfrei. */
interface Edit {
  start: number
  end: number
  replacement: string
}

interface Hit extends Edit {
  length: number
}

/** Überlappendes zu einem Bereich vereinigen, es gilt der Ersatz des längsten. */
function unite(hits: Hit[]): Hit[] {
  hits.sort((a, b) => a.start - b.start)
  const ranges: Hit[] = []
  for (const hit of hits) {
    const last = ranges.at(-1)
    if (!last || hit.start >= last.end) {
      ranges.push({ ...hit })
      continue
    }
    last.end = Math.max(last.end, hit.end)
    if (hit.length > last.length) {
      last.length = hit.length
      last.replacement = hit.replacement
    }
  }
  return ranges
}

/** Ein geschwärzter Text mit der Herkunft jedes Zeichens (#263). */
export interface Traced {
  source: string
  text: string
  /** Pro Zeichen (UTF-16) von `text`: Quellbereich [start, end). */
  start: number[]
  end: number[]
  /** Pro Zeichen: stammt aus einer Schwärzung. */
  locked: boolean[]
}

export type Redactor = ((text: string) => string) & { trace(text: string): Traced }

function applyEdits(text: string, edits: Edit[]): string {
  let result = ''
  let at = 0
  for (const edit of edits) {
    result += text.slice(at, edit.start) + edit.replacement
    at = edit.end
  }
  return result + text.slice(at)
}

/** Wie `applyEdits`, führt dabei die Herkunft nach. */
function applyTraced(traced: Traced, edits: Edit[], lock: boolean): Traced {
  if (edits.length === 0) return traced
  const start: number[] = []
  const end: number[] = []
  const locked: boolean[] = []
  let at = 0
  const keep = (to: number): void => {
    for (; at < to; at++) {
      start.push(traced.start[at])
      end.push(traced.end[at])
      locked.push(traced.locked[at])
    }
  }
  for (const edit of edits) {
    keep(edit.start)
    for (let i = 0; i < edit.replacement.length; i++) {
      start.push(traced.start[edit.start])
      end.push(traced.end[edit.end - 1])
      locked.push(lock)
    }
    at = edit.end
  }
  keep(traced.text.length)
  return { source: traced.source, text: applyEdits(traced.text, edits), start, end, locked }
}

/** `cleanText` mit Herkunft; geht die Zerlegung nicht auf, ist alles gesperrt. */
function traceClean(source: string): Traced {
  const edits: Edit[] = []
  for (const match of source.matchAll(CLUSTER)) {
    const replacement = cleanText(match[0])
    if (replacement !== match[0]) {
      edits.push({ start: match.index, end: match.index + match[0].length, replacement })
    }
  }
  const identity: Traced = {
    source,
    text: source,
    start: Array.from({ length: source.length }, (_, i) => i),
    end: Array.from({ length: source.length }, (_, i) => i + 1),
    locked: new Array<boolean>(source.length).fill(false)
  }
  const traced = applyTraced(identity, edits, false)
  const clean = cleanText(source)
  if (traced.text === clean) return traced
  return {
    source,
    text: clean,
    start: new Array<number>(clean.length).fill(0),
    end: new Array<number>(clean.length).fill(source.length),
    locked: new Array<boolean>(clean.length).fill(true)
  }
}

function matches(text: string, pattern: RegExp, replacement: string): Edit[] {
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    replacement
  }))
}

/**
 * true: Was in `text` an diesen Stellen steht, wird beim Lesen weiterhin
 * ersetzt. Ein angeklebtes Zeichen («xAnna») gäbe den Namen sonst frei (#263).
 */
export function staysRedacted(redact: Redactor, text: string, spans: [number, number][]): boolean {
  if (spans.length === 0) return true
  const { start, end, locked } = redact.trace(text)
  // Einmal über den Text, dann je Bereich nur seine Zeichen: linear auch bei langen Sitzungen
  const readable = new Uint8Array(text.length)
  locked.forEach((isLocked, i) => {
    if (!isLocked) readable.fill(1, start[i], end[i])
  })
  return spans.every(([from, to]) => !readable.subarray(from, to).includes(1))
}

export function createRedactor(source: RedactionSource): Redactor {
  const terms = collectTerms(source)
  const regexes = patterns([...terms.keys()])
  const originals = collectOriginals(source)
  /** So weit reicht ein Begriff höchstens über einen Platzhalter hinaus. */
  const reach = 2 * [...terms.keys()].reduce((max, key) => Math.max(max, key.length), 0) + 8

  const termHits = (text: string): (Hit & { type: PlaceholderType })[] => {
    const haystack = normalizeWithMap(text)
    const addresses = [...text.matchAll(ADDRESS)].map((m) => [m.index, m.index + m[0].length])
    const inAddress = (at: number): boolean => addresses.some(([from, to]) => at >= from && at < to)
    const hits: (Hit & { type: PlaceholderType })[] = []
    for (const regex of regexes) {
      for (const match of foldApostrophes(haystack.normalized).matchAll(regex)) {
        const found = match[1]
        const key = found.replace(SEPARATOR_RUN, ' ')
        const term = terms.get(key)
        if (!term) continue
        const start = haystack.toOriginal[match.index]
        // Namensteile und einzelne Buchstaben nur gross geschrieben, ausser in Adressen
        if (
          (term.rank === NAME_PART || /^\p{L}$/u.test(key)) &&
          !/^\p{Lu}/u.test(text.slice(start)) &&
          !(term.rank === NAME_PART && inAddress(start))
        ) {
          continue
        }
        hits.push({
          start,
          end: originalEnd(haystack, match.index + found.length),
          length: found.length,
          replacement: term.token ?? `[${term.type}]`,
          type: term.type
        })
      }
    }
    return hits
  }

  /**
   * Begriffe, von denen ein Teil als Platzhalter dasteht («[PERSON 1] Tobler»):
   * gesucht wird im Klartext, ersetzt wird der Rest neben dem Platzhalter, immer
   * ohne Nummer. `parts`: an ungeraden Stellen die Platzhalter.
   */
  const remainderHits = (parts: string[]): Hit[] => {
    let offset = 0
    const tokens: { index: number; start: number; end: number; choices: string[] }[] = []
    parts.forEach((part, index) => {
      const choices = index % 2 === 1 ? originals.get(part) : undefined
      if (choices) tokens.push({ index, start: offset, end: offset + part.length, choices })
      offset += part.length
    })
    if (tokens.length === 0 || regexes.length === 0) return []
    const text = parts.join('')
    const hits: Hit[] = []
    /** Klartext von [from, to) mit `values` an Stelle der Platzhalter `near`. */
    const search = (from: number, to: number, near: typeof tokens, values: string[]): void => {
      const pieces: string[] = []
      /** Pro Zeichen des Klartexts: Stelle in `text`, -1 in einem Platzhalter. */
      const at: number[] = []
      let cursor = from
      const keep = (end: number): void => {
        pieces.push(text.slice(cursor, end))
        for (; cursor < end; cursor++) at.push(cursor)
      }
      near.forEach((token, n) => {
        keep(token.start)
        pieces.push(values[n])
        for (let c = 0; c < values[n].length; c++) at.push(-1)
        cursor = token.end
      })
      keep(to)
      const clear = pieces.join('')
      for (const hit of termHits(clear)) {
        if (!at.slice(hit.start, hit.end).includes(-1)) continue
        let run = ''
        let runStart = -1
        for (let c = hit.start; c <= hit.end; c++) {
          if (c < hit.end && at[c] >= 0) {
            if (runStart < 0) runStart = at[c]
            run += clear[c]
            continue
          }
          const lead = /^[^\p{L}\p{M}\p{N}]*/u.exec(run)![0].length
          const rest = run.slice(lead).replace(/[^\p{L}\p{M}\p{N}]+$/u, '')
          // Eine blosse Genitivendung am Platzhalter verrät nichts
          if (rest && !(lead === 0 && /^e?s$/u.test(rest))) {
            const start = runStart + lead
            const replacement = `[${hit.type}]`
            hits.push({ start, end: start + rest.length, length: rest.length, replacement })
          }
          run = ''
          runStart = -1
        }
      }
    }

    // Einmal der ganze Text mit je dem ersten Wortlaut, dann die übrigen Belegungen in der Nähe
    search(
      0,
      text.length,
      tokens,
      tokens.map((token) => token.choices[0])
    )
    tokens.forEach((first, i) => {
      const near = tokens.slice(i).filter((token) => token.start - first.end <= reach)
      if (near.every((token) => token.choices.length === 1)) return
      const from = Math.max(0, first.start - reach)
      const to = Math.min(text.length, near.at(-1)!.end + reach)
      const choices = near.map((token) => token.choices)
      for (const values of combinations(choices)) search(from, to, near, values)
    })
    return hits
  }

  const protectedEdits = (text: string): Edit[] => {
    let offset = 0
    // Ungerade Stellen sind die geschützten
    const parts = text.split(PROTECTED)
    const hits: Hit[] = remainderHits(parts)
    parts.forEach((part, index) => {
      if (index % 2 === 0) {
        for (const hit of termHits(part)) {
          hits.push({ ...hit, start: hit.start + offset, end: hit.end + offset })
        }
      }
      offset += part.length
    })
    return unite(hits)
  }

  const steps: ((text: string) => Edit[])[] = [
    (text) => matches(text, SCOPE_NOTE, ''),
    (text) => matches(text, PASTED_SPEAKER, '[Sprecher]:'),
    protectedEdits
  ]

  // Ohne Tabellen: Lesen und Suchen bleiben so schnell wie ohne Herkunft
  const redact = (text: string): string =>
    steps.reduce((result, step) => applyEdits(result, step(result)), cleanText(text))
  const trace = (text: string): Traced =>
    steps.reduce((traced, step) => applyTraced(traced, step(traced.text), true), traceClean(text))
  return Object.assign(redact, { trace })
}
