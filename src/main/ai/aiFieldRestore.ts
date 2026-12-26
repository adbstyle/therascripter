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

/** null: Ein Platzhalter ohne Nummer lässt sich nicht zuordnen. */
export function restoreField(old: Traced, next: string): Restored | null {
  const known = occurrences(old)
  const wordings = new Map<string, string[]>()
  for (const { token, wording } of known) {
    wordings.set(token, [...(wordings.get(token) ?? []), wording])
  }
  const count = new Map<string, number>()
  for (const [token] of next.matchAll(TOKEN)) count.set(token, (count.get(token) ?? 0) + 1)

  for (const [token, times] of count) {
    if (NUMBERED.test(token)) continue
    const all = wordings.get(token)
    if (!all || (new Set(all).size > 1 && all.length !== times)) return null
  }

  const aligned = align(old.text, known, next)
  let index = 0
  const spans: [number, number][] = []
  let shift = 0
  const text = next.replace(TOKEN, (token, offset: number) => {
    const own = aligned[index++]?.wording
    const all = wordings.get(token)
    // Mit Nummer: weitere Vorkommen bleiben Platzhalter; ohne: ein einziger Wortlaut gilt überall
    const wording =
      (NUMBERED.test(token) || (all && new Set(all).size > 1) ? own : all?.[0]) ?? token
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
