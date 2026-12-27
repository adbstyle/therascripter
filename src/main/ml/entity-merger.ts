import type { PlaceholderType, TranscriptSegment } from '../../shared/types'
import type {
  NerEntity,
  RegexEntity,
  MergedEntity,
  BlocklistEntry
} from '../../shared/types/NerTypes'
import { mapRegexTypeToPlaceholder } from './regex-patterns'
import {
  normalizeUmlaut,
  isWholeWord,
  normalizeWithPositionMap
} from '../../shared/utils/blocklist-matching'

// Re-export shared utilities for existing consumers
export { normalizeUmlaut, isWholeWord }

/** Regex hits that win over shorter NER or Sperrliste hits inside them */
const WHOLE_IDENTIFIERS = new Set(['EMAIL', 'TELEFON', 'AHV', 'VERSICHERUNG', 'STRASSE'])

/** Map flair NER type to Therascript placeholder type */
function mapNerType(nerType: string): PlaceholderType | null {
  switch (nerType) {
    case 'PER':
      return 'PERSON'
    case 'LOC':
      return 'ORT'
    case 'MISC':
      return 'SONSTIGES'
    case 'ORG':
      // ORG entities are IGNORED per Decision #5/#158
      return null
    default:
      return null
  }
}

/**
 * Sperrliste gegen kürzere Funde: der längere geschützte Begriff gewinnt, damit
 * kein Rest davon stehen bleibt. Deckt ein Fund den Begriff schon ab, bleibt er.
 * Überschneiden sie sich nur, entsteht ein Bereich über beide, mit dem Typ des längsten.
 */
function addBlocklistHit(merged: MergedEntity[], hit: MergedEntity, segmentText: string): void {
  const overlapping = merged.filter(
    (e) =>
      e.segmentIndex === hit.segmentIndex && e.charStart < hit.charEnd && e.charEnd > hit.charStart
  )
  if (overlapping.some((e) => e.charStart <= hit.charStart && e.charEnd >= hit.charEnd)) return
  const all = [hit, ...overlapping]
  const charStart = Math.min(...all.map((e) => e.charStart))
  const charEnd = Math.max(...all.map((e) => e.charEnd))
  const longest = all.reduce((a, b) => (b.charEnd - b.charStart > a.charEnd - a.charStart ? b : a))
  for (const other of overlapping) merged.splice(merged.indexOf(other), 1)
  merged.push({
    ...hit,
    type: longest.type,
    text: segmentText.slice(charStart, charEnd),
    charStart,
    charEnd
  })
}

/**
 * Merge NER, Regex, and Blocklist entities with priority: NER > Blocklist > Regex.
 * - ORG entities from NER are ignored (Decision #5/#158)
 * - Whole-word boundary check applied to all
 * - Overlapping entities are skipped (first-come wins by priority), except that
 *   a longer Sperrliste term, e-mail address, phone number etc. replaces or
 *   extends the shorter hits
 * - `partialWords: 'expand'` widens a NER hit inside a word to the whole word
 *   instead of dropping it (notes: a dropped name would reach the AI application)
 */
export function mergeEntities(
  nerEntities: NerEntity[],
  regexEntities: RegexEntity[],
  blocklistEntries: BlocklistEntry[],
  segments: TranscriptSegment[],
  partialWords: 'drop' | 'expand' = 'drop'
): MergedEntity[] {
  const merged: MergedEntity[] = []

  // 1. NER entities (highest priority)
  for (const entity of nerEntities) {
    const placeholderType = mapNerType(entity.type)
    if (!placeholderType) continue // Skip ORG and unknown types

    const segText = segments[entity.segmentIndex]?.text
    if (!segText) continue

    let { charStart, charEnd, text } = entity
    if (!isWholeWord(segText, charStart, charEnd)) {
      if (partialWords === 'drop') continue
      while (charStart > 0 && !isWholeWord(segText, charStart, segText.length)) charStart--
      while (charEnd < segText.length && !isWholeWord(segText, 0, charEnd)) charEnd++
      text = segText.slice(charStart, charEnd)
    }

    merged.push({
      text,
      type: placeholderType,
      source: 'ner',
      segmentIndex: entity.segmentIndex,
      charStart,
      charEnd
    })
  }

  // 2. Blocklist entries (supplements NER)
  for (const entry of sortByLengthDesc(blocklistEntries)) {
    const normalizedTerm = normalizeUmlaut(entry.term.toLowerCase())

    for (let i = 0; i < segments.length; i++) {
      const text = segments[i].text
      const { normalized, toOriginal } = normalizeWithPositionMap(text.toLowerCase())

      // Find all occurrences
      let searchStart = 0
      while (true) {
        const idx = normalized.indexOf(normalizedTerm, searchStart)
        if (idx === -1) break

        // Map normalized positions back to original text positions
        const origStart = toOriginal[idx]
        const origEnd = toOriginal[idx + normalizedTerm.length]

        if (isWholeWord(text, origStart, origEnd)) {
          const hit: MergedEntity = {
            text: text.substring(origStart, origEnd),
            type: entry.placeholderType,
            source: 'blocklist',
            segmentIndex: i,
            charStart: origStart,
            charEnd: origEnd
          }
          addBlocklistHit(merged, hit, text)
        }

        searchStart = idx + 1
      }
    }
  }

  // 3. Regex entities (lowest priority, except that contact identifiers are never cut apart)
  for (const entity of regexEntities) {
    let { charStart, charEnd, text } = entity
    const hits = merged.filter(
      (e) =>
        e.segmentIndex === entity.segmentIndex && e.charStart < charEnd && e.charEnd > charStart
    )
    if (hits.length > 0) {
      if (!WHOLE_IDENTIFIERS.has(entity.regexType)) continue
      if (hits.some((e) => e.charStart <= charStart && e.charEnd >= charEnd)) continue
      const enclosed = hits.every((e) => e.charStart >= charStart && e.charEnd <= charEnd)
      // An address sticking out on one side of a hit: replace both as one
      if (!enclosed && entity.regexType !== 'EMAIL') continue
      charStart = Math.min(charStart, ...hits.map((e) => e.charStart))
      charEnd = Math.max(charEnd, ...hits.map((e) => e.charEnd))
      text = segments[entity.segmentIndex].text.slice(charStart, charEnd)
      for (const hit of hits) merged.splice(merged.indexOf(hit), 1)
    }

    merged.push({
      text,
      type: mapRegexTypeToPlaceholder(entity.regexType),
      source: 'ner', // Regex is also automatic detection
      segmentIndex: entity.segmentIndex,
      charStart,
      charEnd
    })
  }

  // Sort by segment index, then char position
  merged.sort((a, b) => {
    if (a.segmentIndex !== b.segmentIndex) return a.segmentIndex - b.segmentIndex
    return a.charStart - b.charStart
  })

  return merged
}

/** Sort blocklist entries by term length (longest first) for longest-match-first */
function sortByLengthDesc(entries: BlocklistEntry[]): BlocklistEntry[] {
  return [...entries].sort((a, b) => b.term.length - a.term.length)
}
