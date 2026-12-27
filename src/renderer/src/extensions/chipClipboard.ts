import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { type Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { formatPlaceholderToken } from '../../../shared/utils/formatPlaceholderToken'
import type { TipTapPlaceholderChipAttrs } from '../../../shared/types/TipTapDocument'
import { mapNodes } from './mapNodes'
import {
  decodeSpeakers,
  dropScopeNote,
  encodeSpeakers,
  prependScopeNote,
  scopeNoteForSelection,
  speakerNamesIn
} from './speakerClipboard'

const CHIP = 'placeholderChip'

/** Identity and `original` of each copied chip, in document order. */
type CopyRecord = Array<{ key: string; original: string; textOnly?: boolean }>

const chipClipboardKey = new PluginKey('chipClipboard')

/**
 * Call before the editor state is replaced to drop the undo history: the last
 * copy survives it, but its ids may meanwhile denote someone else, so its chips
 * are pasted as their clear text, neither as chips nor as tokens.
 */
export function keepCopyAsText(state: EditorState): void {
  chipClipboardKey.get(state)?.spec.keepCopyAsText()
}

function chipKey(chip: PMNode): string {
  const { entityId, type, number, source } = chip.attrs as TipTapPlaceholderChipAttrs
  return `${entityId}\0${type}\0${number}\0${source}`
}

function chipsOf(fragment: Fragment): PMNode[] {
  const chips: PMNode[] = []
  fragment.descendants((node) => {
    if (node.type.name === CHIP) chips.push(node)
  })
  return chips
}

/**
 * A chip's `original` (the clear name) is never rendered to HTML, so pasted
 * chips arrive without it. They get it back only when the paste provably
 * stems from the editor's last copy — same chips in the same order — and then
 * each chip its own variant ("Ruth Gerber" vs. "Frau Gerber" under one
 * entityId). Everything else (another session, where entityIds like
 * `person-1` denote a different person; HTML from an older app version or an
 * external app; a copy from before the editor was closed) becomes inert text
 * `[PERSON 1]`: a chip without `original` would break "Platzhalter entfernen"
 * and the EntityMap reconciliation.
 */
function restorePastedChips(slice: Slice, record: CopyRecord | null): Slice {
  const chips = chipsOf(slice.content)
  if (chips.length === 0) return slice

  const fromLastCopy =
    record !== null &&
    record.length === chips.length &&
    chips.every((chip, i) => chipKey(chip) === record[i].key)

  let index = 0
  const content = mapNodes(slice.content, CHIP, (chip) => {
    const copied = fromLastCopy ? record[index++] : null
    if (copied && !copied.textOnly) {
      return chip.type.create({ ...chip.attrs, original: copied.original }, null, chip.marks)
    }
    return chip.type.schema.text(
      copied?.original || formatPlaceholderToken(chip.attrs as TipTapPlaceholderChipAttrs),
      chip.marks
    )
  })
  return new Slice(content, slice.openStart, slice.openEnd)
}

/**
 * Remembers the chips of every Cmd+C / Cmd+X and restores them on paste. The
 * record belongs to this editor and dies with it — clear names live only as
 * long as the session is open, which also scopes restoration to that session.
 * Only real clipboard writes update it: a drag start must not replace the
 * record while the clipboard still holds the earlier copy.
 *
 * Speaker labels (#257) leave with their resolved name and this editor's
 * origin and are restored only from that origin. They share this plugin's
 * `transformPasted` because an internal drag is recognized by the identity of
 * its slice: a second plugin replacing the slice first would turn the dragged
 * chips into text.
 *
 * A copy of the whole transcript is led by the note on whose view the names
 * come from. It must not come back as text, so a paste or internal drag that
 * stems from this editor loses it again; elsewhere it is ordinary text. Only
 * the last copy or drag counts: without a note of its own, a first paragraph of
 * the same words is part of the transcript.
 */
export function chipClipboardPlugin(): Plugin {
  let lastCopy: CopyRecord | null = null
  let origin = crypto.randomUUID()
  /** Note leading the last copy or cut, and the last drag; null if it had none. */
  let copiedNote: string | null = null
  let draggedNote: string | null = null
  // A drag leaves the clipboard, and with it the note of the last copy, as it is
  let dragStarting = false
  // Known from the HTML flavor even when the text flavor is pasted (Shift+Cmd+V)
  let pastingOwnCopy = false
  // The next destroy of the view is a history reset, not the end of the editor
  let keeping = false

  const remember = (view: EditorView): boolean => {
    const { selection } = view.state
    // ProseMirror writes nothing to the clipboard for an empty selection
    if (!selection.empty) {
      lastCopy = chipsOf(selection.content().content).map((chip) => ({
        key: chipKey(chip),
        original: (chip.attrs as TipTapPlaceholderChipAttrs).original
      }))
    }
    return false
  }

  return new Plugin({
    key: chipClipboardKey,
    keepCopyAsText: () => {
      keeping = true
      lastCopy = lastCopy?.map((chip) => ({ ...chip, textOnly: true })) ?? null
    },
    props: {
      handleDOMEvents: {
        copy: remember,
        cut: remember,
        dragstart: () => {
          dragStarting = true
          return false
        },
        paste: (_view, event) => {
          const html = event.clipboardData?.getData('text/html') ?? ''
          pastingOwnCopy = html.includes(`@${origin}`)
          return false
        },
        drop: () => {
          pastingOwnCopy = false
          return false
        }
      },
      transformCopied(slice, view) {
        const encoded = encodeSpeakers(slice, speakerNamesIn(view.state), origin)
        const note = scopeNoteForSelection(view.state)
        if (dragStarting) draggedNote = note
        else copiedNote = note
        dragStarting = false
        return note === null ? encoded : prependScopeNote(encoded, note, view.state)
      },
      transformPasted(slice, view) {
        // Internal drag: ProseMirror drops the dragged slice itself, originals
        // included — but as transformCopied left it, speakers encoded
        const internalDrag = view.dragging?.slice === slice
        const note = internalDrag ? draggedNote : pastingOwnCopy ? copiedNote : null
        const own = note === null ? slice : dropScopeNote(slice, note)
        return decodeSpeakers(internalDrag ? own : restorePastedChips(own, lastCopy), origin)
      }
    },
    // Also fires when a new state replaces the plugin array (ReviewEditor's
    // history reset at load, before any copy) — the record is dropped then too,
    // and speakers copied before count as foreign.
    view: () => ({
      destroy: () => {
        if (keeping) {
          keeping = false
          return
        }
        lastCopy = null
        origin = crypto.randomUUID()
      }
    })
  })
}
