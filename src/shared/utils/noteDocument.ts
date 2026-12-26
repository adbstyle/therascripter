import type { EntityMap, EntitySource, PlaceholderType } from '../types/EntityMap'
import type {
  TipTapDocument,
  TipTapInlineNode,
  TipTapPlaceholderChip,
  TipTapPlaceholderChipAttrs
} from '../types/TipTapDocument'
import { formatPlaceholderToken } from './formatPlaceholderToken'
import { tiptapParagraphToText } from './tiptapToText'

/**
 * Notiz als Dokument mit Platzhaltern (#265). Eine Zeile des Texts ist ein
 * Absatz; der Text wird nie getrimmt, damit Zeilen- und Absatznummern gleich
 * bleiben. Ein Dokument wird nur gespeichert, solange es Platzhalter enthält.
 */

export const PLACEHOLDER_TYPES: readonly PlaceholderType[] = [
  'PERSON',
  'ORT',
  'DATUM',
  'KONTAKT',
  'ORGANISATION',
  'MEDIZINISCH',
  'SONSTIGES'
]

const SOURCES: readonly EntitySource[] = ['ner', 'blocklist', 'manual']

interface JsonNode {
  type?: unknown
  text?: unknown
  attrs?: unknown
  content?: unknown
}

function asNode(value: unknown): JsonNode {
  return typeof value === 'object' && value !== null ? (value as JsonNode) : {}
}

function childrenOf(node: JsonNode): unknown[] {
  return Array.isArray(node.content) ? node.content : []
}

export function textToNoteDoc(text: string): TipTapDocument {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => ({
      type: 'paragraph',
      content: line.length > 0 ? [{ type: 'text', text: line }] : []
    }))
  }
}

/** Klartext (`original`) bzw. Text mit Platzhaltern (`token`). */
export function noteDocText(document: TipTapDocument, chips: 'original' | 'token'): string {
  return document.content
    .map((paragraph) =>
      tiptapParagraphToText(paragraph, {
        includeSpeakers: false,
        includeTimestamps: false,
        compact: false,
        chips
      })
    )
    .join('\n')
}

export function noteDocChips(document: TipTapDocument): TipTapPlaceholderChip[] {
  return document.content.flatMap((paragraph) =>
    paragraph.content.filter((node) => node.type === 'placeholderChip')
  )
}

function chipAttrs(value: unknown): TipTapPlaceholderChipAttrs | null {
  const attrs = asNode(value) as Record<string, unknown>
  const { entityId, type, number, source, original } = attrs
  if (typeof entityId !== 'string' || !entityId) return null
  if (!PLACEHOLDER_TYPES.includes(type as PlaceholderType)) return null
  if (!Number.isInteger(number)) return null
  if (typeof original !== 'string' || !original) return null
  return {
    entityId,
    type: type as PlaceholderType,
    number: number as number,
    source: SOURCES.includes(source as EntitySource) ? (source as EntitySource) : 'manual',
    original: original.replace(/[\r\n]+/g, ' ')
  }
}

/**
 * Nur Absätze, Text und Platzhalter. Umbrüche trennen Absätze; alles andere
 * (Formatierung, Sprecher, Zeitmarken) fällt weg.
 */
export function normalizeNoteDoc(value: unknown): TipTapDocument {
  const lines: TipTapInlineNode[][] = []
  const pushText = (text: string): void => {
    text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines[lines.length - 1].push({ type: 'text', text: part })
    })
  }
  const inline = (child: unknown): void => {
    const node = asNode(child)
    if (node.type === 'text') {
      if (typeof node.text === 'string') pushText(node.text)
    } else if (node.type === 'placeholderChip') {
      const attrs = chipAttrs(node.attrs)
      if (attrs) lines[lines.length - 1].push({ type: 'placeholderChip', attrs })
      else {
        const original = (asNode(node.attrs) as Record<string, unknown>).original
        if (typeof original === 'string') pushText(original)
      }
    } else if (node.type === 'hardBreak') {
      lines.push([])
    } else {
      childrenOf(node).forEach(inline)
    }
  }
  const block = (child: unknown): void => {
    const node = asNode(child)
    if (node.type === 'paragraph') {
      lines.push([])
      childrenOf(node).forEach(inline)
    } else {
      childrenOf(node).forEach(block)
    }
  }
  block(value)
  if (lines.length === 0) lines.push([])
  return { type: 'doc', content: lines.map((content) => ({ type: 'paragraph', content })) }
}

/**
 * EntityMap passend zum Dokument: nur Einträge mit Platzhalter (kein Original
 * überlebt seinen letzten), fehlende werden aus dem Platzhalter ergänzt.
 * Reihenfolge wie im Dokument, damit gleiche Inhalte gleich gespeichert werden.
 * Steht die gespeicherte Schreibweise in keinem Platzhalter mehr, gilt die
 * längste der verbliebenen.
 */
export function reconcileNoteEntityMap(document: TipTapDocument, entityMap: EntityMap): EntityMap {
  const result: EntityMap = {}
  const spellings = new Map<string, string[]>()
  for (const { attrs } of noteDocChips(document)) {
    spellings.set(attrs.entityId, [...(spellings.get(attrs.entityId) ?? []), attrs.original])
  }
  for (const { attrs } of noteDocChips(document)) {
    if (result[attrs.entityId]) continue
    const entry = entityMap[attrs.entityId]
    const present = spellings.get(attrs.entityId)!
    result[attrs.entityId] = entry
      ? {
          original: present.includes(entry.original)
            ? entry.original
            : present.reduce((a, b) => (b.length > a.length ? b : a)),
          placeholder: entry.placeholder,
          type: entry.type,
          source: entry.source
        }
      : {
          original: attrs.original,
          placeholder: formatPlaceholderToken(attrs),
          type: attrs.type,
          source: attrs.source
        }
  }
  return result
}

/**
 * Reiner neuer Text, Platzhalter aus dem alten Dokument: Zeilen mit
 * unverändertem Klartext behalten ihre, der Reihe nach zugeordnet.
 */
export function carryChips(oldDocument: TipTapDocument, newText: string): TipTapDocument {
  const kept = new Map<string, TipTapInlineNode[][]>()
  const oldLines = noteDocText(oldDocument, 'original').split('\n')
  oldDocument.content.forEach((paragraph, i) => {
    const queue = kept.get(oldLines[i]) ?? []
    queue.push(paragraph.content)
    kept.set(oldLines[i], queue)
  })
  const next = textToNoteDoc(newText)
  newText.split('\n').forEach((line, i) => {
    const content = kept.get(line)?.shift()
    if (content) next.content[i] = { type: 'paragraph', content }
  })
  return next
}

export type NoteContentInput = { text: string } | { document: unknown; entityMap: EntityMap }

export interface NoteContent {
  text: string
  /** null: ohne Platzhalter, dann sind auch die anderen beiden null. */
  document: TipTapDocument | null
  entityMap: EntityMap | null
  pseudoText: string | null
}

/** Die gespeicherten Spalten einer Notiz aus der Eingabe, auf Basis des Bestands. */
export function deriveNoteContent(
  current: Pick<NoteContent, 'document' | 'entityMap'>,
  input: NoteContentInput
): NoteContent {
  const document =
    'document' in input
      ? normalizeNoteDoc(input.document)
      : current.document
        ? carryChips(current.document, input.text)
        : textToNoteDoc(input.text)
  const text = noteDocText(document, 'original')
  if (noteDocChips(document).length === 0) {
    return { text, document: null, entityMap: null, pseudoText: null }
  }
  const entityMap = 'entityMap' in input ? input.entityMap : (current.entityMap ?? {})
  return {
    text,
    document,
    entityMap: reconcileNoteEntityMap(document, entityMap),
    pseudoText: noteDocText(document, 'token')
  }
}
