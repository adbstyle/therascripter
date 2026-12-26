import type { EntityMap, PlaceholderSnapshot } from '../../shared/types'
import { tokensOf, uniqueOriginalsByToken } from '../../shared/utils/resolvePlaceholders'
import { TYPE_PATTERN, type Traced } from './aiRedaction'

/**
 * Titel und Zusammenfassung, die eine KI-Anwendung zurückschreibt (#263): sie
 * kennt nur die geschwärzte Fassung. Was dort durch einen Platzhalter ersetzt
 * ist, bekommt beim Speichern wieder seinen Wortlaut (PC 4). Rein.
 */

const TOKEN = new RegExp(`\\[(?:${TYPE_PATTERN})(?: \\d+)?\\]|\\[Sprecher\\]:`, 'g')
const NUMBERED = / \d+\]$/

/**
 * Satzende: Umbruch, «!», «?», oder ein Punkt nach einem Platzhalter oder einem Wort ab
 * fünf Buchstaben. Lieber zu lange Sätze als eine Grenze bei «Dr.» oder «z. B.».
 */
const SENTENCE_END = /\n|[!?](?=\s)|(?<=\]|\p{L}{5})\.(?=\s+[\p{Lu}[«])/gu

/** Wo ein Platzhalter steht: sein Satz und die Lage darin. */
interface Place {
  sentence: number
  key: string
}

function placeFinder(text: string): (at: number) => Place {
  const ends = [...text.matchAll(SENTENCE_END)].map((match) => match.index + match[0].length)
  return (at) => {
    let sentence = 0
    while (sentence < ends.length && ends[sentence] <= at) sentence++
    const raw = text.slice(sentence === 0 ? 0 : ends[sentence - 1], ends[sentence] ?? text.length)
    const lead = raw.length - raw.trimStart().length
    const offset = at - (sentence === 0 ? 0 : ends[sentence - 1]) - lead
    return { sentence, key: `${offset}\n${raw.trim()}` }
  }
}

/** Platzhalter ohne Nummer, hinter denen verschiedene Wortlaute stehen: Wortlaute der Reihe nach. */
function mixedTokens(known: Occurrence[]): Map<string, Occurrence[]> {
  const byToken = new Map<string, Occurrence[]>()
  for (const entry of known) {
    if (NUMBERED.test(entry.token)) continue
    byToken.set(entry.token, [...(byToken.get(entry.token) ?? []), entry])
  }
  for (const [token, list] of byToken) {
    if (new Set(list.map((entry) => entry.wording)).size < 2) byToken.delete(token)
  }
  return byToken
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
  const before = list.map((entry) => oldPlace(entry.at).key)
  const after = positionsOf(next, token).map((at) => newPlace(at).key)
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
 * mehrere verschiedene im selben Satz umstellt («A schlägt B» → «A wird von B geschlagen»),
 * vertauscht die Personen. Ein solcher Satz muss bleiben, wie er ist.
 */
export function rearranges(old: Traced, next: string): boolean {
  const oldPlace = placeFinder(old.text)
  const newPlace = placeFinder(next)
  for (const [token, list] of mixedTokens(occurrences(old))) {
    const before = list.map((entry) => oldPlace(entry.at))
    const after = positionsOf(next, token).map(newPlace)
    const crowded = (all: Place[], i: number): boolean =>
      all.some(
        (other, j) => other.sentence === all[i].sentence && list[j]?.wording !== list[i].wording
      )
    const moved = before.some(
      (place, i) => (crowded(before, i) || crowded(after, i)) && place.key !== after[i]?.key
    )
    if (moved) return true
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

/** null: Ein Platzhalter ohne Nummer lässt sich nicht zuordnen. Nie raten, wer gemeint ist. */
export function restoreField(old: Traced, next: string): Restored | null {
  const known = occurrences(old)
  const mixed = mixedTokens(known)
  for (const [token] of next.matchAll(TOKEN)) {
    if (NUMBERED.test(token)) continue
    if (!known.some((entry) => entry.token === token)) return null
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
    // Mit Nummer: weitere Vorkommen bleiben Platzhalter. Ohne: ein einziger Wortlaut gilt
    // überall, verschiedene nur an unveränderter Stelle (oben geprüft), der Reihe nach
    const wording =
      (NUMBERED.test(token)
        ? own
        : (mixed.get(token)?.[nth] ?? known.find((entry) => entry.token === token))!.wording) ??
      token
    if (wording !== token) spans.push([offset + shift, offset + shift + wording.length])
    shift += wording.length - token.length
    return wording
  })
  return { text, spans }
}

/**
 * Snapshot nach einer Änderung der KI-Anwendung (PC 1): jedes Token bekommt
 * seine heutige Bedeutung, ausser es stand schon im alten Text mit einer
 * festgehaltenen. Alte Einträge bleiben, sie schwärzen weiterhin; ein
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
    if (old.has(token) && typeof previous?.[token] === 'string') continue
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
