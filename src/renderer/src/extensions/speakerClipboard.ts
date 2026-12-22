import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Slice, type Node as PMNode } from '@tiptap/pm/model'
import type { SpeakerNames } from '../../../shared/types/Speakers'
import { resolveSpeakerName } from '../../../shared/utils/speakerNames'
import { clipboardNodeText } from '../utils/clipboardText'
import { mapNodes } from './mapNodes'

const SPEAKER = 'speakerLabel'

const speakerNamesKey = new PluginKey<SpeakerNames>('speakerNames')

/** Transaction that sets the names of the assigned speakers (#257), without a document change. */
export function setSpeakerNames(state: EditorState, names: SpeakerNames): Transaction {
  return state.tr.setMeta(speakerNamesKey, names).setMeta('addToHistory', false)
}

export function speakerNamesIn(state: EditorState): SpeakerNames {
  return speakerNamesKey.getState(state) ?? {}
}

/** Holds the names for copying; on screen `SpeakerLabelView` reads them from its context. */
export function speakerNamesPlugin(): Plugin<SpeakerNames> {
  return new Plugin<SpeakerNames>({
    key: speakerNamesKey,
    state: {
      init: () => ({}),
      apply: (tr, names) => (tr.getMeta(speakerNamesKey) as SpeakerNames | undefined) ?? names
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
