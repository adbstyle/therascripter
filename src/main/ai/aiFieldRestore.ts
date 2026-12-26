import type { EntityMap, PlaceholderSnapshot } from '../../shared/types'
import type {
  TipTapDocument,
  TipTapInlineNode,
  TipTapPlaceholderChipAttrs
} from '../../shared/types/TipTapDocument'
import { formatPlaceholderToken } from '../../shared/utils/formatPlaceholderToken'
import { tokensOf, uniqueOriginalsByToken } from '../../shared/utils/resolvePlaceholders'
import { cleanText, TYPE_PATTERN, type Traced } from './aiRedaction'

/**
 * Die Zusammenfassung, die eine KI-Anwendung zurückschreibt (#263): sie kennt
 * nur die geschwärzte Fassung. Was dort durch einen Platzhalter ersetzt ist,
 * bekommt beim Speichern wieder seinen Wortlaut (PC 4). Einen Titel liest sie
 * nie: er läuft mit leerem altem Text hindurch, Platzhalter ohne Nummer werden
 * abgelehnt, solche mit Nummer bleiben stehen. `rearranges` prüft die
 * Korrekturen am Transkript. Rein.
 */

const TOKEN = new RegExp(`\\[(?:${TYPE_PATTERN})(?: \\d+)?\\]|\\[Sprecher\\]:`, 'g')
const NUMBERED = / \d+\]$/

/**
 * Satzende: eine neue Sprecherzeile, «!», «?», oder ein Punkt nach einem Platzhalter
 * oder einem Wort ab fünf Buchstaben. Ein Umbruch allein trennt keinen Satz (PDF-Text
 * ist hart umbrochen). Lieber zu lange Sätze als eine Grenze bei «Dr.» oder «z. B.».
 */
const SENTENCE_END = new RegExp(
  `\\n(?=\\s*\\[(?!(?:${TYPE_PATTERN})(?: \\d+)?\\])[^[\\]\\n]{1,60}\\]:)` +
    '|[!?](?=\\s)|(?<=\\]|\\p{L}{5})\\.(?=\\s+[\\p{Lu}[«])',
  'gu'
)

/** Wo ein Platzhalter steht: sein Satz und die Lage darin. */
function placeFinder(text: string): (at: number) => string {
  const ends = [...text.matchAll(SENTENCE_END)].map((match) => match.index + match[0].length)
  return (at) => {
    let sentence = 0
    while (sentence < ends.length && ends[sentence] <= at) sentence++
    const from = sentence === 0 ? 0 : ends[sentence - 1]
    const raw = text.slice(from, ends[sentence] ?? text.length)
    const lead = raw.length - raw.trimStart().length
    return `${at - from - lead}\n${raw.trim()}`
  }
}

/**
 * Platzhalter, bei denen offen ist, wer gemeint ist: Token → seine Vorkommen in `known`.
 * Ohne Nummer: verschiedene Wortlaute irgendwo im Eintrag (`known` oder `elsewhere`).
 * Mit Nummer: ein stehen gebliebenes Token, das laut `snapshot` nicht (sicher) dieselbe
 * Person meint wie der geschwärzte Klartext daneben (Nummern werden neu vergeben).
 */
function mixedTokens(
  known: Occurrence[],
  elsewhere: Occurrence[] = [],
  snapshot: PlaceholderSnapshot | null = null
): Map<string, Occurrence[]> {
  const mixed = new Map<string, Occurrence[]>()
  for (const token of new Set(known.map((entry) => entry.token))) {
    const list = known.filter((entry) => entry.token === token)
    const open = NUMBERED.test(token)
      ? list.some((entry) => entry.wording === token) &&
        list.some((entry) => entry.wording !== token && entry.wording !== snapshot?.[token])
      : new Set(
          [...list, ...elsewhere.filter((entry) => entry.token === token)].map(
            (entry) => entry.wording
          )
        ).size > 1
    if (open) mixed.set(token, list)
  }
  return mixed
}

const positionsOf = (text: string, token: string): number[] =>
  [...text.matchAll(TOKEN)].filter(([found]) => found === token).map((match) => match.index)

/**
 * true: Jedes Vorkommen in `next` steht unverändert dort, wo das gleich vielte stand
 * (gleicher Satz, gleiche Lage), und kein anderer Wortlaut sah genauso aus.
 */
function samePlaces(old: string, list: Occurrence[], next: string, token: string): boolean {
  const oldPlace = placeFinder(old)
  const newPlace = placeFinder(next)
  const before = list.map((entry) => oldPlace(entry.at))
  const after = positionsOf(next, token).map(newPlace)
  return (
    after.length === before.length &&
    after.every((key, i) => key === before[i]) &&
    before.every((key, i) =>
      before.every((other, j) => key !== other || list[i].wording === list[j].wording)
    )
  )
}

/**
 * Für das Transkript (#263): die Platzhalter bleiben dort in ihrer Reihenfolge, doch wer
 * die Sätze um sie herum umschreibt («A schlägt B» → «A wird von B geschlagen», oder zwei
 * Sätze tauscht), vertauscht die Personen. Ein Aufruf darf deshalb nie Sätze mit
 * verschiedenen Wortlauten hinter demselben Platzhalter ändern.
 */
export function rearranges(old: Traced, next: string): boolean {
  const oldPlace = placeFinder(old.text)
  const newPlace = placeFinder(next)
  for (const [token, list] of mixedTokens(occurrences(old))) {
    const after = positionsOf(next, token).map(newPlace)
    const changed = list.filter((entry, i) => oldPlace(entry.at) !== after[i])
    if (new Set(changed.map((entry) => entry.wording)).size > 1) return true
  }
  return false
}

interface Occurrence {
  token: string
  /** Lage in der geschwärzten Fassung. */
  at: number
  wording: string
}

function occurrences(old: Traced): Occurrence[] {
  return [...old.text.matchAll(TOKEN)].map((match) => ({
    token: match[0],
    at: match.index,
    wording: old.source.slice(old.start[match.index], old.end[match.index + match[0].length - 1])
  }))
}

/**
 * false: Die Schwärzung hat etwas entfernt, statt es durch einen Platzhalter zu
 * ersetzen (Sicht-Zeile). Die KI-Anwendung hat es nie gesehen, ein neu
 * geschriebener Text verlöre es.
 */
export function replacesOnly(old: Traced): boolean {
  const covered = new Uint8Array(old.source.length)
  old.text.split('').forEach((_, i) => covered.fill(1, old.start[i], old.end[i]))
  if (
    cleanText(
      old.source
        .split('')
        .filter((_, i) => !covered[i])
        .join('')
    ) !== ''
  )
    return false
  const inToken = new Uint8Array(old.text.length)
  for (const match of old.text.matchAll(TOKEN)) {
    inToken.fill(1, match.index, match.index + match[0].length)
  }
  return old.locked.every((locked, i) => !locked || inToken[i] === 1)
}

/**
 * true: Jeder Platzhalter, hinter dem verdeckter Text steht, kommt in `next`
 * so oft vor wie in der gelesenen Fassung, ein nummerierter mindestens so oft.
 * `restoreField` liesse ihn weglassen und damit Text löschen, den die
 * KI-Anwendung nie gesehen hat. Ein zusätzlicher ohne Nummer bekäme den
 * Wortlaut der anderen, obwohl er aus einem anderen Eintrag jemand anderen
 * meinen kann (#265).
 */
export function keepsHidden(old: Traced, next: string): boolean {
  const hidden = new Set(
    occurrences(old)
      .filter((entry) => entry.wording !== entry.token)
      .map((entry) => entry.token)
  )
  return [...hidden].every((token) => {
    const before = positionsOf(old.text, token).length
    const after = positionsOf(next, token).length
    return NUMBERED.test(token) ? after >= before : after === before
  })
}

/**
 * Die Platzhalter einer Notiz (#265) zurück in den neuen Text `next` (mit
 * Platzhaltern, Verdecktes schon wieder eingesetzt). Jedes Token eines Chips
 * muss genau so oft vorkommen wie zuvor: keines geht verloren, und ein
 * zusätzliches meinte vielleicht jemand anderen. Stehen hinter einem Token
 * verschiedene Originale (oder auch ein wörtliches Token), nur an unveränderten
 * Stellen. Tokens ohne Chip bleiben Text. null: nicht sicher zuordenbar.
 */
export function restoreChips(document: TipTapDocument, next: string): TipTapDocument | null {
  const known: (Occurrence & { attrs: TipTapPlaceholderChipAttrs | null })[] = []
  let old = ''
  document.content.forEach((paragraph, line) => {
    if (line > 0) old += '\n'
    for (const node of paragraph.content) {
      if (node.type === 'text') {
        for (const match of node.text.matchAll(TOKEN)) {
          known.push({ token: match[0], at: old.length + match.index, wording: '', attrs: null })
        }
        old += node.text
      } else if (node.type === 'placeholderChip') {
        const token = formatPlaceholderToken(node.attrs)
        const wording = `${node.attrs.entityId}\n${node.attrs.original}`
        known.push({ token, at: old.length, wording, attrs: node.attrs })
        old += token
      }
    }
  })

  const chips = new Map<string, typeof known>()
  for (const { token } of known.filter((entry) => entry.attrs)) {
    chips.set(
      token,
      known.filter((entry) => entry.token === token)
    )
  }
  for (const [token, list] of chips) {
    if (positionsOf(next, token).length !== list.length) return null
    const mixed = new Set(list.map((entry) => entry.wording)).size > 1
    if (mixed && !samePlaces(old, list, next, token)) return null
  }

  const seen = new Map<string, number>()
  const content = next.split('\n').map((line) => {
    const inline: TipTapInlineNode[] = []
    let cursor = 0
    for (const match of line.matchAll(TOKEN)) {
      const nth = seen.get(match[0]) ?? 0
      seen.set(match[0], nth + 1)
      // Gleiche Originale oder gleiche Stellen: das gleich vielte Vorkommen
      const attrs = chips.get(match[0])?.[nth].attrs
      if (!attrs) continue
      if (match.index > cursor) {
        inline.push({ type: 'text', text: line.slice(cursor, match.index) })
      }
      inline.push({ type: 'placeholderChip', attrs })
      cursor = match.index + match[0].length
    }
    if (cursor < line.length) inline.push({ type: 'text', text: line.slice(cursor) })
    return { type: 'paragraph' as const, content: inline }
  })
  return { type: 'doc', content }
}

/** Wie viele Zeichen rund um zwei gleiche Platzhalter übereinstimmen; Anfang und Ende zählen. */
function context(a: string, i: number, b: string, j: number, length: number): number {
  let before = 0
  while (before < i && before < j && a[i - 1 - before] === b[j - 1 - before]) before++
  if (before === i && before === j) before++
  const x = i + length
  const y = j + length
  let after = 0
  while (x + after < a.length && a[x + after] === b[y + after]) after++
  if (x + after === a.length && y + after === b.length) after++
  return before + after
}

/**
 * Welches alte Vorkommen jedes neue ist (PC 4): zuerst die mit unveränderter
 * Umgebung, die übrigen desselben Platzhalters der Reihe nach.
 */
function align(old: string, known: Occurrence[], next: string): (Occurrence | undefined)[] {
  const found = [...next.matchAll(TOKEN)]
  const result = new Array<Occurrence | undefined>(found.length)
  const used = new Set<Occurrence>()
  const pairs = found.flatMap((match, i) =>
    known
      .filter((entry) => entry.token === match[0])
      .map((entry) => ({
        i,
        entry,
        score: context(old, entry.at, next, match.index, match[0].length)
      }))
  )
  // Ein Leerzeichen allein sagt nichts; bei Gleichstand bleibt die Reihenfolge
  for (const { i, entry, score } of pairs.sort((a, b) => b.score - a.score)) {
    if (score < 3 || result[i] || used.has(entry)) continue
    result[i] = entry
    used.add(entry)
  }
  found.forEach(([token], i) => {
    if (result[i]) return
    const entry = known.find((candidate) => candidate.token === token && !used.has(candidate))
    if (entry) used.add(entry)
    result[i] = entry
  })
  return result
}

export interface Restored {
  text: string
  /** Stellen in `text`, an denen wieder ein Wortlaut statt des Platzhalters steht. */
  spans: [number, number][]
}

/**
 * null: Ein Platzhalter lässt sich nicht zuordnen. Nie raten, wer gemeint ist.
 * `elsewhere`: was die KI-Anwendung im selben Eintrag sonst noch liest (Transkript).
 */
export function restoreField(
  old: Traced,
  next: string,
  elsewhere: Traced | null = null,
  snapshot: PlaceholderSnapshot | null = null
): Restored | null {
  const known = occurrences(old)
  const mixed = mixedTokens(known, elsewhere ? occurrences(elsewhere) : [], snapshot)
  for (const [token] of next.matchAll(TOKEN)) {
    if (!NUMBERED.test(token) && !known.some((entry) => entry.token === token)) return null
    const list = mixed.get(token)
    if (list && !samePlaces(old.text, list, next, token)) return null
  }

  const aligned = align(old.text, known, next)
  let index = 0
  const seen = new Map<string, number>()
  const spans: [number, number][] = []
  let shift = 0
  const text = next.replace(TOKEN, (token, offset: number) => {
    const own = aligned[index++]?.wording
    const nth = seen.get(token) ?? 0
    seen.set(token, nth + 1)
    // Offen, wer gemeint ist: nur an unveränderter Stelle (oben geprüft), der Reihe nach.
    // Sonst mit Nummer: weitere Vorkommen bleiben Platzhalter; ohne: der eine Wortlaut überall
    const wording =
      mixed.get(token)?.[nth]?.wording ??
      (NUMBERED.test(token) ? own : known.find((entry) => entry.token === token)!.wording) ??
      token
    if (wording !== token) spans.push([offset + shift, offset + shift + wording.length])
    shift += wording.length - token.length
    return wording
  })
  return { text, spans }
}

/**
 * Snapshot nach einer Änderung der KI-Anwendung (PC 1): jedes neue Token
 * bekommt seine heutige Bedeutung. Was schon im alten Text stand, behält die
 * festgehaltene und bleibt ohne eine solche unaufgelöst. Alte Einträge bleiben, sie schwärzen weiterhin; ein
 * verdrängter wandert unter `[PERSON 3]#1`, das kein Platzhalter trifft.
 */
export function mergeSnapshot(
  text: string,
  previousText: string | null,
  previous: PlaceholderSnapshot | null,
  entityMap: EntityMap | null
): PlaceholderSnapshot | null {
  const current = uniqueOriginalsByToken(entityMap)
  const old = tokensOf(previousText ?? '')
  const snapshot: PlaceholderSnapshot = { ...previous }
  for (const token of tokensOf(text)) {
    if (old.has(token)) continue
    const original = current.get(token)
    if (original === undefined) continue
    const displaced = snapshot[token]
    if (typeof displaced === 'string' && displaced !== original) {
      let n = 1
      while (snapshot[`${token}#${n}`] !== undefined) n++
      snapshot[`${token}#${n}`] = displaced
    }
    snapshot[token] = original
  }
  return Object.keys(snapshot).length > 0 ? snapshot : null
}
