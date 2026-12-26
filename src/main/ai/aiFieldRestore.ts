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

/** Je Platzhalter der geschwärzten Fassung die Wortlaute der Reihe nach. */
function wordings(old: Traced): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const match of old.text.matchAll(TOKEN)) {
    const wording = old.source.slice(
      old.start[match.index],
      old.end[match.index + match[0].length - 1]
    )
    result.set(match[0], [...(result.get(match[0]) ?? []), wording])
  }
  return result
}

export interface Restored {
  text: string
  /** Stellen in `text`, an denen wieder ein Wortlaut statt des Platzhalters steht. */
  spans: [number, number][]
}

/** null: Ein Platzhalter ohne Nummer lässt sich nicht zuordnen. */
export function restoreField(old: Traced, next: string): Restored | null {
  const before = wordings(old)
  const count = new Map<string, number>()
  for (const [token] of next.matchAll(TOKEN)) count.set(token, (count.get(token) ?? 0) + 1)

  for (const [token, times] of count) {
    if (NUMBERED.test(token)) continue
    const known = before.get(token)
    if (!known || (new Set(known).size > 1 && known.length !== times)) return null
  }

  const seen = new Map<string, number>()
  const spans: [number, number][] = []
  let shift = 0
  const text = next.replace(TOKEN, (token, offset: number) => {
    const index = seen.get(token) ?? 0
    seen.set(token, index + 1)
    const known = before.get(token)
    // Mit Nummer: weitere Vorkommen bleiben Platzhalter
    const wording =
      (NUMBERED.test(token) || (known && new Set(known).size > 1) ? known?.[index] : known?.[0]) ??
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
 * festgehaltenen. Alte Einträge bleiben, sie schwärzen weiterhin.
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
    if (original !== undefined) snapshot[token] = original
  }
  return Object.keys(snapshot).length > 0 ? snapshot : null
}
