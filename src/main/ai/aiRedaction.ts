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
 * wird auch dort ersetzt, wo es als Klartext wiederkommt (Titel,
 * Zusammenfassung, Wiederholung im Transkript). Im Zweifel mehr schwärzen.
 * Rein: keine Datenbank, keine Dateien.
 */

export interface RedactionSource {
  document: unknown
  entityMap: Record<string, unknown>
  /** Titel- und Zusammenfassungs-Snapshot: Token → Original. */
  snapshots: Record<string, unknown>[]
  blocklist: Pick<BlocklistEntry, 'term' | 'placeholderType'>[]
}

const TYPE_PATTERN = Object.keys(PLACEHOLDER_TYPES).join('|')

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
const INVISIBLE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g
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
  const type = typeof token === 'string' ? /^\[([A-ZÄÖÜ]+) \d+\]$/.exec(token)?.[1] : undefined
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

/** E-Mail- und Web-Adressen: dort stehen Namen klein geschrieben. */
const ADDRESS = /[^\s<>()]*@[^\s<>()]+|(?:https?:\/\/|www\.)[^\s<>()]+/giu

interface Hit {
  start: number
  end: number
  length: number
  replacement: string
}

export function createRedactor(source: RedactionSource): (text: string) => string {
  const terms = collectTerms(source)
  const regexes = patterns([...terms.keys()])

  const replaceTerms = (text: string): string => {
    const haystack = normalizeWithMap(text)
    const addresses = [...text.matchAll(ADDRESS)].map((m) => [m.index, m.index + m[0].length])
    const inAddress = (at: number): boolean => addresses.some(([from, to]) => at >= from && at < to)
    const hits: Hit[] = []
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
          replacement: term.token ?? `[${term.type}]`
        })
      }
    }
    if (hits.length === 0) return text

    // Überlappendes zu einem Bereich vereinigen, es gilt der Ersatz des längsten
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
    let result = text
    for (const { start, end, replacement } of ranges.reverse()) {
      result = result.slice(0, start) + replacement + result.slice(end)
    }
    return result
  }

  return (text) =>
    cleanText(text)
      .replace(SCOPE_NOTE, '')
      .replace(PASTED_SPEAKER, '[Sprecher]:')
      .split(PROTECTED)
      // Ungerade Stellen sind die geschützten
      .map((part, index) => (index % 2 === 1 ? part : replaceTerms(part)))
      .join('')
}
