import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Stellen eines Pseudonyms im Text (Liste «Pseudonymisierungen»): wie bei
 * `searchHighlight` nur Decorations — nie Dokument oder Auswahl, sonst liefe
 * der Autosave.
 */

export interface ChipSpotsState {
  entityId: string
  /** Positionen der Chips in Dokumentreihenfolge, nie leer. */
  positions: number[]
  /** Index der aktiven Stelle in `positions`. */
  active: number
  decorations: DecorationSet
}

type ChipSpotsMeta = { entityId: string; delta: 1 | -1 } | null

const chipSpotsKey = new PluginKey<ChipSpotsState | null>('chipSpots')

function findPositions(doc: PMNode, entityId: string): number[] {
  const positions: number[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'placeholderChip' && node.attrs.entityId === entityId) {
      positions.push(pos)
    }
  })
  return positions
}

function spotsState(
  doc: PMNode,
  entityId: string,
  positions: number[],
  active: number
): ChipSpotsState {
  const decorations = DecorationSet.create(
    doc,
    positions.map((pos, index) =>
      Decoration.node(pos, pos + 1, {
        class: index === active ? 'chip-spot chip-spot-active' : 'chip-spot'
      })
    )
  )
  return { entityId, positions, active, decorations }
}

export function chipSpots(state: EditorState): ChipSpotsState | null {
  return chipSpotsKey.getState(state) ?? null
}

/** Zur nächsten bzw. vorherigen Stelle; am Ende geht es vorne weiter. */
export function stepChipSpot(state: EditorState, entityId: string, delta: 1 | -1): Transaction {
  const meta: ChipSpotsMeta = { entityId, delta }
  return state.tr.setMeta(chipSpotsKey, meta).setMeta('addToHistory', false)
}

export function clearChipSpots(state: EditorState): Transaction {
  return state.tr.setMeta(chipSpotsKey, null).setMeta('addToHistory', false)
}

export const ChipSpots = Extension.create({
  name: 'chipSpots',

  addProseMirrorPlugins() {
    return [
      new Plugin<ChipSpotsState | null>({
        key: chipSpotsKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(chipSpotsKey) as ChipSpotsMeta | undefined
            if (meta === null) return null
            if (meta) {
              const positions = findPositions(tr.doc, meta.entityId)
              const count = positions.length
              if (count === 0) return null
              let active = meta.delta === 1 ? 0 : count - 1
              if (value?.entityId === meta.entityId) {
                active = (value.active + meta.delta + count) % count
              }
              return spotsState(tr.doc, meta.entityId, positions, active)
            }
            if (!value || !tr.docChanged) return value
            const positions = findPositions(tr.doc, value.entityId)
            if (positions.length === 0) return null
            const mapped = tr.mapping.map(value.positions[value.active])
            const next = positions.findIndex((pos) => pos >= mapped)
            const active = next < 0 ? positions.length - 1 : next
            return spotsState(tr.doc, value.entityId, positions, active)
          }
        },
        props: {
          decorations: (state) => chipSpotsKey.getState(state)?.decorations
        }
      })
    ]
  }
})
