import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Transkripte mit Sprechern als Gruppenchat: jeder Absatz ist eine Sprechblase,
 * die des Users rechts. Reine Decorations — das gespeicherte Dokument, die
 * Zwischenablage, der Autosave und die Suche merken davon nichts. Ein Absatz
 * ohne eigenen Sprecher (z. B. nach Enter) setzt den darüber fort, ohne Namen;
 * vor dem ersten Sprecher bleibt Text ohne Blase.
 */

interface Range {
  from: number
  to: number
}

export interface Bubble extends Range {
  /** Sprecher der Blase (erster im Absatz, sonst der von oben). */
  speaker: string
  /** Name auf eigener Zeile: nur wenn davor nichts als Zeit und Leerraum steht. */
  heading: Range | null
  /** Leerraum um den Namen, der auf dessen Zeile nichts beitragen darf. */
  gaps: Gap[]
}

interface Gap extends Range {
  side: 'before' | 'after'
}

/** Blase eines Absatzes; `from` ist die Position VOR dem Absatz-Knoten. */
function paragraphBubble(node: PMNode, from: number, carried: string | null): Bubble | null {
  let speaker: string | null = null
  let heading: Range | null = null
  const gaps: Gap[] = []
  const before: Gap[] = []
  let onlyLeading = true

  node.forEach((child, offset, index) => {
    const pos = from + 1 + offset
    if (child.type.name === 'speakerLabel') {
      speaker ??= String(child.attrs.speaker)
      if (!onlyLeading) return
      onlyLeading = false
      heading = { from: pos, to: pos + child.nodeSize }
      gaps.push(...before)
      const next = index + 1 < node.childCount ? node.child(index + 1) : null
      const text = next?.isText ? (next.text ?? '') : ''
      const followed = text.length > 1 || index + 2 < node.childCount
      if (/^\s/.test(text) && followed)
        gaps.push({ from: heading.to, to: heading.to + 1, side: 'after' })
    } else if (!onlyLeading || child.type.name === 'timestamp') {
      return
    } else if (child.isText && !child.text?.trim()) {
      before.push({ from: pos, to: pos + child.nodeSize, side: 'before' })
    } else {
      onlyLeading = false
    }
  })

  const owner = speaker ?? carried
  if (owner === null) return null
  return { from, to: from + node.nodeSize, speaker: owner, heading, gaps }
}

/** Sprechblasen der Absätze auf oberster Ebene. */
export function bubbleLayout(doc: PMNode): Bubble[] {
  const bubbles: Bubble[] = []
  let carried: string | null = null
  doc.forEach((node, offset) => {
    if (node.type.name !== 'paragraph') return
    const bubble = paragraphBubble(node, offset, carried)
    if (bubble) bubbles.push(bubble)
    node.forEach((child) => {
      if (child.type.name === 'speakerLabel') carried = String(child.attrs.speaker)
    })
  })
  return bubbles
}

/** Alles, was die Decorations bestimmt, ausser den Positionen der Absätze. */
function signatureOf(doc: PMNode, bubbles: Bubble[]): string {
  const layout = bubbles.map(({ from, speaker, heading, gaps }) => [
    speaker,
    heading ? heading.from - from : null,
    gaps.map((gap) => [gap.side, gap.from - from])
  ])
  return JSON.stringify([doc.childCount, layout])
}

interface BubbleState {
  selfKeys: readonly string[]
  signature: string
  decorations: DecorationSet
}

// `spec` je Decoration, damit `map` eine verlorene meldet (onRemove)
const SPEC = { speakerBubble: true }

function decorate(doc: PMNode, bubbles: Bubble[], selfKeys: readonly string[]): DecorationSet {
  const decorations: Decoration[] = []
  for (const { from, to, speaker, heading, gaps } of bubbles) {
    const self = selfKeys.includes(speaker) ? ' speaker-bubble-self' : ''
    decorations.push(Decoration.node(from, to, { class: `speaker-bubble${self}` }, SPEC))
    if (heading) {
      decorations.push(
        Decoration.node(heading.from, heading.to, { class: 'speaker-heading' }, SPEC)
      )
    }
    for (const gap of gaps) {
      decorations.push(
        Decoration.inline(gap.from, gap.to, { class: `speaker-gap-${gap.side}` }, SPEC)
      )
    }
  }
  return DecorationSet.create(doc, decorations)
}

function build(doc: PMNode, selfKeys: readonly string[]): BubbleState {
  const bubbles = bubbleLayout(doc)
  return {
    selfKeys,
    signature: signatureOf(doc, bubbles),
    decorations: decorate(doc, bubbles, selfKeys)
  }
}

export const speakerBubblesKey = new PluginKey<BubbleState>('speakerBubbles')

/** Transaktion, die die Sprecher des Users setzt — ohne Dokumentänderung. */
export function setSpeakerBubbles(state: EditorState, selfKeys: readonly string[]): Transaction {
  return state.tr.setMeta(speakerBubblesKey, selfKeys).setMeta('addToHistory', false)
}

export function speakerBubblesPlugin(): Plugin<BubbleState> {
  return new Plugin<BubbleState>({
    key: speakerBubblesKey,
    state: {
      init: (_config, state) => build(state.doc, []),
      apply(tr, previous) {
        const selfKeys = tr.getMeta(speakerBubblesKey) as readonly string[] | undefined
        if (selfKeys !== undefined) return build(tr.doc, selfKeys)
        if (!tr.docChanged) return previous
        // Beim Tippen bleibt der Aufbau gleich: verschieben statt neu bauen
        // (lange Transkripte)
        const bubbles = bubbleLayout(tr.doc)
        const signature = signatureOf(tr.doc, bubbles)
        if (signature === previous.signature) {
          let lost = false
          const decorations = previous.decorations.map(tr.mapping, tr.doc, {
            onRemove: () => {
              lost = true
            }
          })
          if (!lost) return { ...previous, decorations }
        }
        return {
          selfKeys: previous.selfKeys,
          signature,
          decorations: decorate(tr.doc, bubbles, previous.selfKeys)
        }
      }
    },
    props: {
      decorations(state) {
        return speakerBubblesKey.getState(state)?.decorations
      }
    }
  })
}

export const SpeakerBubbles = Extension.create({
  name: 'speakerBubbles',
  addProseMirrorPlugins() {
    return [speakerBubblesPlugin()]
  }
})
