import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import type { SpeakerNames } from '../../../shared/types/Speakers'
import { resolveSpeakerName } from '../../../shared/utils/speakerNames'
import { clipboardNodeText } from '../utils/clipboardText'
import { mapNodes } from './mapNodes'

const SPEAKER = 'speakerLabel'

interface CopiedSpeakers {
  names: SpeakerNames
  /** Whose view the names come from; leads a copy of the whole transcript. */
  scopeNote: string | null
}

const speakerNamesKey = new PluginKey<CopiedSpeakers>('speakerNames')

/**
 * Transaction that sets the names of the assigned speakers (#257) and the note
 * on their view, without a document change.
 */
export function setSpeakerNames(
  state: EditorState,
  names: SpeakerNames,
  scopeNote: string | null = null
): Transaction {
  return state.tr.setMeta(speakerNamesKey, { names, scopeNote }).setMeta('addToHistory', false)
}

export function speakerNamesIn(state: EditorState): SpeakerNames {
  return speakerNamesKey.getState(state)?.names ?? {}
}

function hasSpeaker(content: Fragment): boolean {
  let found = false
  content.descendants((node) => {
    found ||= node.type.name === SPEAKER
    return !found
  })
  return found
}

/** Note for a copy of the current selection: only if nothing of the transcript is left out. */
export function scopeNoteForSelection(state: EditorState): string | null {
  const note = speakerNamesKey.getState(state)?.scopeNote
  if (!note || !hasSpeaker(state.doc.content)) return null
  const { from, to } = state.selection
  let complete = true
  state.doc.descendants((node, pos) => {
    if (node.isInline && (pos < from || pos + node.nodeSize > to)) complete = false
    return complete
  })
  return complete ? note : null
}

/** The note as first paragraph, followed by an empty one — like the copy button's text. */
export function prependScopeNote(slice: Slice, note: string, state: EditorState): Slice {
  const { schema } = state
  const { paragraph } = schema.nodes
  const lead = Fragment.from([paragraph.create(null, schema.text(note)), paragraph.create()])
  return new Slice(lead.append(slice.content), slice.openStart, slice.openEnd)
}

/** Reverses `prependScopeNote`; plain text arrives without the empty paragraph. */
export function dropScopeNote(slice: Slice, notes: ReadonlySet<string>): Slice {
  const { content } = slice
  if (content.childCount < 2 || !notes.has(content.child(0).textContent)) return slice
  const lead = content.child(1).content.size === 0 ? 2 : 1
  const size = content.child(0).nodeSize + (lead === 2 ? content.child(1).nodeSize : 0)
  return new Slice(content.cut(size), slice.openStart, slice.openEnd)
}

/** Holds the names for copying; on screen `SpeakerLabelView` reads them from its context. */
export function speakerNamesPlugin(): Plugin<CopiedSpeakers> {
  return new Plugin<CopiedSpeakers>({
    key: speakerNamesKey,
    state: {
      init: () => ({ names: {}, scopeNote: null }),
      apply: (tr, value) => (tr.getMeta(speakerNamesKey) as CopiedSpeakers | undefined) ?? value
    }
  })
}

function mapSpeakers(slice: Slice, map: (speaker: PMNode) => PMNode): Slice {
  return new Slice(mapNodes(slice.content, SPEAKER, map), slice.openStart, slice.openEnd)
}

/**
 * The slice as it leaves the editor: every speaker with its resolved name as
 * `label` and `origin` appended to its key ("A@<origin>"). The key is only
 * meaningful within one session, and two sessions often use the same keys.
 * The origin travels in `speaker` because an attribute of its own would end up
 * in every stored document.
 */
export function encodeSpeakers(slice: Slice, names: SpeakerNames, origin: string): Slice {
  return mapSpeakers(slice, (node) => {
    const { speaker, label } = node.attrs as { speaker: string; label: string }
    const attrs = {
      speaker: `${speaker}@${origin}`,
      label: resolveSpeakerName(speaker, label, names)
    }
    return node.type.create(attrs, null, node.marks)
  })
}

/**
 * Reverses `encodeSpeakers` for a slice from the same origin; the label goes
 * back to "Person A", so no resolved name reaches the stored document. Speakers
 * of any other origin become ordinary text (`[Klient:in 1]:`): their key would
 * denote someone else here.
 */
export function decodeSpeakers(slice: Slice, origin: string): Slice {
  const suffix = `@${origin}`
  return mapSpeakers(slice, (node) => {
    const speaker = String(node.attrs.speaker)
    if (!speaker.endsWith(suffix)) {
      return node.type.schema.text(clipboardNodeText(node), node.marks)
    }
    const key = speaker.slice(0, -suffix.length)
    return node.type.create({ speaker: key, label: `Person ${key}` }, null, node.marks)
  })
}
