import type { EntityMap, PlaceholderType } from '../../shared/types'
import type { MergedEntity } from '../../shared/types/NerTypes'
import type { TipTapDocument, TipTapInlineNode } from '../../shared/types/TipTapDocument'
import { formatPlaceholderToken } from '../../shared/utils/formatPlaceholderToken'
import { PLACEHOLDER_TYPES, noteDocChips } from '../../shared/utils/noteDocument'
import { getCanonicalName, namesMatch, TITLE_PREFIXES } from './coreference-resolver'

/**
 * Erkannte Stellen in eine Notiz einsetzen (#265), ohne vorhandene Platzhalter
 * anzutasten. `segmentIndex` ist die Zeile, `charStart`/`charEnd` die Stelle im
 * Klartext der Zeile.
 *
 * Vorhandene Platzhalter und wörtliche wie `[PERSON 1]` (aus Notizen einer
 * KI-Anwendung) bleiben. Ragt ein Fund über einen Platzhalter hinaus, wird nur
 * der freie Rest ersetzt, damit nichts davon im Klartext stehen bleibt.
 */

const LITERAL_TOKEN = new RegExp(`\\[(${PLACEHOLDER_TYPES.join('|')})(?: (\\d+))?\\]`, 'g')

interface Span {
  start: number
  end: number
}

interface Found extends Span {
  line: number
  text: string
  type: PlaceholderType
  source: MergedEntity['source']
}

interface Group {
  type: PlaceholderType
  /** Schreibweisen für den Abgleich, in Kleinbuchstaben. */
  texts: Set<string>
  names: string[]
  /** null: neu, die Nummer folgt in der Reihenfolge des Vorkommens. */
  entityId: string | null
  original: string
  source: MergedEntity['source']
}

type Occupied = Span & { chip?: TipTapInlineNode }

function lineLayout(content: TipTapInlineNode[]): { text: string; occupied: Occupied[] } {
  let text = ''
  const occupied: Occupied[] = []
  for (const node of content) {
    if (node.type === 'text') text += node.text
    else if (node.type === 'placeholderChip') {
      const start = text.length
      text += node.attrs.original
      occupied.push({ start, end: text.length, chip: node })
    }
  }
  for (const match of text.matchAll(LITERAL_TOKEN)) {
    const span = { start: match.index, end: match.index + match[0].length }
    if (!occupied.some((o) => o.start < span.end && o.end > span.start)) occupied.push(span)
  }
  return { text, occupied: occupied.sort((a, b) => a.start - b.start) }
}

/** Die freien Teile eines Funds; Zeichen ohne Inhalt und blosse Anreden entfallen. */
function freeParts(text: string, span: Span, occupied: Span[]): Span[] {
  const hits = occupied.filter((o) => o.start < span.end && o.end > span.start)
  if (hits.length === 0) return [span]
  const parts: Span[] = []
  let cursor = span.start
  for (const hit of [...hits, { start: span.end, end: span.end }]) {
    let start = cursor
    let end = Math.min(hit.start, span.end)
    cursor = Math.max(cursor, hit.end)
    while (start < end && /[\s,;:()-]/.test(text[start])) start++
    while (end > start && /[\s,;:()-]/.test(text[end - 1])) end--
    const part = text.slice(start, end)
    if (/[\p{L}\p{N}]/u.test(part) && !TITLE_PREFIXES.includes(part.toLowerCase())) {
      parts.push({ start, end })
    }
  }
  return parts
}

/** Höchste vergebene Nummer je Typ, in der EntityMap und als Text in der Notiz. */
function highestNumbers(entityMap: EntityMap, lines: string[]): Map<PlaceholderType, number> {
  const highest = new Map<PlaceholderType, number>()
  const see = (type: PlaceholderType, number: number): void => {
    highest.set(type, Math.max(highest.get(type) ?? 0, number))
  }
  for (const entry of Object.values(entityMap)) {
    see(entry.type, Number(entry.placeholder.match(/\d+/)?.[0] ?? 0))
  }
  for (const line of lines) {
    for (const match of line.matchAll(LITERAL_TOKEN)) {
      see(match[1] as PlaceholderType, Number(match[2] ?? 0))
    }
  }
  return highest
}

function addText(group: Group, text: string): void {
  group.texts.add(text.toLowerCase())
  group.names.push(getCanonicalName(text))
}

/**
 * Gleiche Schreibweise, sonst bei Personen über den Namen — aber nur, wenn eine
 * Seite ein einzelnes Wort ist und genau eine Person passt. Ein voller Name
 * passt nie über den blossen Nachnamen zu jemandem, der schon einen anderen hat.
 */
function findGroup(groups: Group[], found: Found): Group | null {
  const sameType = groups.filter((group) => group.type === found.type)
  const exact = sameType.find((group) => group.texts.has(found.text.toLowerCase()))
  if (exact) return exact
  if (found.type !== 'PERSON') return null
  const name = getCanonicalName(found.text)
  const single = (value: string): boolean => !/\s/.test(value)
  const matches = sameType.filter((group) => {
    const full = group.names.filter((other) => !single(other))
    const others = !single(name) && full.length > 0 ? full : group.names
    return others.some(
      (other) => other === name || ((single(name) || single(other)) && namesMatch(name, other))
    )
  })
  return matches.length === 1 ? matches[0] : null
}

export function mergeIntoNote(
  document: TipTapDocument,
  entityMap: EntityMap,
  entities: MergedEntity[]
): { document: TipTapDocument; entityMap: EntityMap; added: number } {
  const layouts = document.content.map((paragraph) => lineLayout(paragraph.content))

  const found: Found[] = []
  const sorted = [...entities].sort(
    (a, b) => a.segmentIndex - b.segmentIndex || a.charStart - b.charStart || b.charEnd - a.charEnd
  )
  for (const entity of sorted) {
    const layout = layouts[entity.segmentIndex]
    if (!layout || entity.charEnd > layout.text.length) continue
    const taken: Span[] = [
      ...layout.occupied,
      ...found.filter((other) => other.line === entity.segmentIndex)
    ]
    for (const part of freeParts(
      layout.text,
      { start: entity.charStart, end: entity.charEnd },
      taken
    )) {
      found.push({
        ...part,
        line: entity.segmentIndex,
        text: layout.text.slice(part.start, part.end),
        type: entity.type,
        source: entity.source
      })
    }
  }

  const groups: Group[] = []
  const byId = new Map<string, Group>()
  for (const [entityId, entry] of Object.entries(entityMap)) {
    const group: Group = {
      type: entry.type,
      texts: new Set(),
      names: [],
      entityId,
      original: entry.original,
      source: entry.source
    }
    addText(group, entry.original)
    groups.push(group)
    byId.set(entityId, group)
  }
  for (const { attrs } of noteDocChips(document)) {
    const group = byId.get(attrs.entityId)
    if (group) addText(group, attrs.original)
  }

  // Volle Namen zuerst: ein einzelner Nachname sieht dann alle, die passen
  const words = (text: string): number => getCanonicalName(text).split(/\s+/).length
  const assigned = new Map<Found, Group>()
  for (const item of [...found].sort((a, b) => words(b.text) - words(a.text))) {
    let group = findGroup(groups, item)
    if (!group) {
      group = {
        type: item.type,
        texts: new Set(),
        names: [],
        entityId: null,
        original: item.text,
        source: item.source
      }
      groups.push(group)
    }
    addText(group, item.text)
    if (item.text.length > group.original.length && !byId.has(group.entityId ?? '')) {
      group.original = item.text
    }
    assigned.set(item, group)
  }

  const result: EntityMap = { ...entityMap }
  const highest = highestNumbers(
    entityMap,
    layouts.map((layout) => layout.text)
  )
  const chips: Found[][] = document.content.map(() => [])
  const nodes = new Map<Found, TipTapInlineNode>()
  for (const item of found) {
    const group = assigned.get(item)!
    if (!group.entityId) {
      const number = (highest.get(group.type) ?? 0) + 1
      highest.set(group.type, number)
      let entityId = `${group.type.toLowerCase()}-${number}`
      while (result[entityId]) entityId += 'n'
      group.entityId = entityId
      result[entityId] = {
        original: group.original,
        placeholder: formatPlaceholderToken({ type: group.type, number }),
        type: group.type,
        source: group.source
      }
    }
    const entry = result[group.entityId]
    nodes.set(item, {
      type: 'placeholderChip',
      attrs: {
        entityId: group.entityId,
        type: entry.type,
        number: Number(entry.placeholder.match(/\d+/)?.[0] ?? 1),
        source: entry.source,
        original: item.text
      }
    })
    chips[item.line].push(item)
  }

  const content = document.content.map((paragraph, line) => {
    if (chips[line].length === 0) return paragraph
    const { text, occupied } = layouts[line]
    const marks = [
      ...occupied.flatMap((o) => (o.chip ? [{ start: o.start, end: o.end, node: o.chip }] : [])),
      ...chips[line].map((item) => ({ start: item.start, end: item.end, node: nodes.get(item)! }))
    ].sort((a, b) => a.start - b.start)
    const inline: TipTapInlineNode[] = []
    let cursor = 0
    for (const mark of marks) {
      if (mark.start > cursor) inline.push({ type: 'text', text: text.slice(cursor, mark.start) })
      inline.push(mark.node)
      cursor = mark.end
    }
    if (cursor < text.length) inline.push({ type: 'text', text: text.slice(cursor) })
    return { type: 'paragraph' as const, content: inline }
  })

  return { document: { type: 'doc', content }, entityMap: result, added: found.length }
}
