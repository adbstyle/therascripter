import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Transkripte mit Sprechern als Gruppenchat: jeder Absatz ist eine Sprechblase,
 * die des Users rechts. Nur Decorations und der Cursor (nie in der Namenszeile) — das gespeicherte Dokument, die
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

function decorate(doc: PMNode, bubbles: Bubble[], selfKeys: readonly string[]): DecorationSet {
  const decorations: Decoration[] = []
  for (const { from, to, speaker, heading, gaps } of bubbles) {
    const self = selfKeys.includes(speaker) ? ' speaker-bubble-self' : ''
    decorations.push(Decoration.node(from, to, { class: `speaker-bubble${self}` }))
    if (heading) {
      decorations.push(Decoration.node(heading.from, heading.to, { class: 'speaker-heading' }))
    }
    for (const gap of gaps) {
      decorations.push(Decoration.inline(gap.from, gap.to, { class: `speaker-gap-${gap.side}` }))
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

/** Erste Stelle des Texts unter dem Namen. */
function textStartOf(bubble: Bubble, heading: Range): number {
  return bubble.gaps.find(({ side }) => side === 'after')?.to ?? heading.to
}

/**
 * Wohin ein Cursor gehört, der in der Namenszeile gelandet ist (Pfeiltasten,
 * Pos1, Klick). Vor dem Namen ist er unsichtbar, und Getipptes stünde vor dem
 * Sprecher, der damit seine Zeile verlöre; direkt hinter dem Namen stünde es
 * vor dem Leerzeichen und klebte in Kopie und Export am Namen. Rückwärts geht es
 * in den Absatz davor, sonst an den Anfang des Texts. `null`: Cursor steht
 * richtig.
 */
function outsideHeadingRow(
  state: EditorState,
  previousHead: number,
  byPointer: boolean,
  byArrowLeft = false
): Selection | null {
  const { selection, doc } = state
  if (!(selection instanceof TextSelection) || !selection.empty) return null
  const { $head } = selection
  if ($head.depth !== 1 || $head.parent.type.name !== 'paragraph') return null
  const bubble = paragraphBubble($head.parent, $head.before(), '')
  if (!bubble?.heading) return null
  const textStart = textStartOf(bubble, bubble.heading)
  if ($head.pos >= textStart) return null
  // Direkt hinter dem Namen landet auch Pos1: nur Pfeil links will weiter zurück
  const backwards = $head.pos === bubble.heading.to ? byArrowLeft : previousHead > $head.pos
  if (!byPointer && backwards) {
    const above = Selection.findFrom(doc.resolve($head.before()), -1, true)
    if (above) return above
  }
  return TextSelection.create(doc, textStart)
}

export const speakerBubblesKey = new PluginKey<BubbleState>('speakerBubbles')

/** Transaktion, die die Sprecher des Users setzt — ohne Dokumentänderung. */
export function setSpeakerBubbles(state: EditorState, selfKeys: readonly string[]): Transaction {
  return state.tr.setMeta(speakerBubblesKey, selfKeys).setMeta('addToHistory', false)
}

export function speakerBubblesPlugin(): Plugin<BubbleState> {
  let byArrowLeft = false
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
    appendTransaction(transactions, oldState, state) {
      // Nur reines Bewegen: Bearbeiten und Rückgängig setzen den Cursor selbst
      if (transactions.some((tr) => tr.docChanged)) return null
      if (!transactions.some((tr) => tr.selectionSet)) return null
      // Bei gedrückter Maustaste nicht eingreifen (siehe mousedown)
      if (transactions.some((tr) => tr.getMeta('pointer'))) return null
      const selection = outsideHeadingRow(state, oldState.selection.head, false, byArrowLeft)
      if (!selection) return null
      const tr = state.tr.setSelection(selection)
      // Nur mitscrollen, wenn die Bewegung selbst es tat (Tasten, nicht Befehle)
      return transactions.some((each) => each.scrolledIntoView) ? tr.scrollIntoView() : tr
    },
    props: {
      decorations(state) {
        return speakerBubblesKey.getState(state)?.decorations
      },
      handleDOMEvents: {
        keydown(_view, event) {
          // Cmd+Pfeil links ist auf dem Mac «an den Zeilenanfang», wie Pos1
          byArrowLeft = event.key === 'ArrowLeft' && !event.metaKey
          return false
        },
        // Ein Klick wird erst nach dem Loslassen korrigiert: ein Versetzen
        // während des Drückens bräche das Markieren durch Ziehen ab
        mousedown(view) {
          byArrowLeft = false
          const correct = (): void => {
            setTimeout(() => {
              if (view.isDestroyed) return
              const selection = outsideHeadingRow(view.state, 0, true)
              if (selection) view.dispatch(view.state.tr.setSelection(selection))
            })
          }
          view.dom.ownerDocument.addEventListener('mouseup', correct, { once: true })
          return false
        }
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
