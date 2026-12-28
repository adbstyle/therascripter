import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { ChipSpots } from './chipSpots'
import { PlaceholderChip } from './placeholderChip'
import { SearchHighlight } from './searchHighlight'
import { clipboardNodeText, serializeClipboardText } from '../utils/clipboardText'
import { formatPlaceholderToken } from '../../../shared/utils/formatPlaceholderToken'
import { PLACEHOLDER_TYPES } from '../../../shared/utils/noteDocument'
import type { EntityMap, PlaceholderType } from '../../../shared/types'

/**
 * Schema einer Notiz (#265): nur Absätze, Text und Platzhalter. Eine Zeile ist
 * ein Absatz, deshalb trennt auch Shift+Enter den Absatz.
 */
const NoteKeys = Extension.create({
  name: 'noteKeys',
  addKeyboardShortcuts() {
    return { 'Shift-Enter': () => this.editor.commands.splitBlock() }
  }
})

export const NOTE_EXTENSIONS = [
  StarterKit.configure({
    blockquote: false,
    bold: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    hardBreak: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    trailingNode: false,
    underline: false
  }),
  NoteKeys,
  PlaceholderChip,
  SearchHighlight,
  ChipSpots
]

/** Eingefügter reiner Text: jede Zeile ein Absatz, Leerzeilen bleiben. */
export function parseNoteText(text: string, schema: Schema): Slice {
  const paragraphs = text
    .split(/\r\n?|\n/)
    .map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line) : null))
  return new Slice(Fragment.from(paragraphs), 1, 1)
}

/** Fremdes HTML: ein Zeilenumbruch trennt Absätze (das Schema kennt keinen). */
export function splitPastedBreaks(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '</p><p>')
}

/** Kopierter reiner Text: ein Absatz je Zeile, auch führende Leerzeilen. */
export function serializeNoteClipboard(slice: Slice): string {
  const lines: string[] = []
  let inline = ''
  slice.content.forEach((node) => {
    if (node.type.name === 'paragraph') {
      lines.push(serializeClipboardText(new Slice(Fragment.from(node), 0, 0)))
    } else {
      inline += clipboardNodeText(node)
    }
  })
  return inline + lines.join('\n')
}

const LITERAL_TOKEN = new RegExp(`\\[(${PLACEHOLDER_TYPES.join('|')}) (\\d+)\\]`, 'g')

/**
 * Als Text geschriebene Platzhalter wie `[PERSON 3]` (aus Notizen einer
 * KI-Anwendung) belegen ihre Nummer: neue Platzhalter zählen darüber weiter.
 */
export function literalTokenNumbers(doc: PMNode): EntityMap {
  const highest = new Map<PlaceholderType, number>()
  doc.descendants((node) => {
    if (!node.isText) return
    for (const match of node.text!.matchAll(LITERAL_TOKEN)) {
      const type = match[1] as PlaceholderType
      highest.set(type, Math.max(highest.get(type) ?? 0, Number(match[2])))
    }
  })
  const reserved: EntityMap = {}
  for (const [type, number] of highest) {
    reserved[`reserved-${type}`] = {
      original: '',
      placeholder: formatPlaceholderToken({ type, number }),
      type,
      source: 'manual'
    }
  }
  return reserved
}
