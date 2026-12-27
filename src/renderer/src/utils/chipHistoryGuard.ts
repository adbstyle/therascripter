import { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { Editor } from '@tiptap/core'
import { keepCopyAsText } from '../extensions/chipClipboard'

/**
 * Eine von aussen übernommene Fassung steht nicht im Rückgängig-Verlauf und
 * kennt die dort liegenden Platzhalter nicht: sie kann die Nummer eines im
 * Editor gelöschten an eine andere Angabe vergeben (#265). Cmd+Z brächte dann
 * zwei unter einer Nummer zurück; in diesem Fall wird der Verlauf verworfen.
 * Vorher Ausgeschnittenes bleibt einfügbar, dann als Klartext.
 */

function chipsById(doc: PMNode): Map<string, Set<string>> {
  const chips = new Map<string, Set<string>>()
  doc.descendants((node) => {
    if (node.type.name !== 'placeholderChip') return
    const id = node.attrs.entityId as string
    const originals = chips.get(id) ?? new Set<string>()
    originals.add((node.attrs.original as string).toLowerCase())
    chips.set(id, originals)
  })
  return chips
}

export function createChipHistoryGuard(): {
  /** Alle Platzhalter merken, die der Verlauf zurückbringen kann. */
  remember: (doc: PMNode) => void
  /** Nach dem Übernehmen; `before` ist das Dokument davor. */
  afterExternal: (editor: Editor, before: PMNode) => void
} {
  const seen = new Map<string, Set<string>>()
  const remember = (doc: PMNode): void => {
    for (const [id, originals] of chipsById(doc)) {
      seen.set(id, new Set([...(seen.get(id) ?? []), ...originals]))
    }
  }
  return {
    remember,
    afterExternal(editor, before) {
      const present = chipsById(before)
      const reused = [...chipsById(editor.state.doc)].some(([id, originals]) => {
        const earlier = seen.get(id)
        return !present.has(id) && !!earlier && ![...originals].some((o) => earlier.has(o))
      })
      if (reused) {
        const { doc, selection, plugins } = editor.state
        keepCopyAsText(editor.state)
        editor.view.updateState(EditorState.create({ doc, selection, plugins }))
        seen.clear()
      }
      remember(editor.state.doc)
    }
  }
}
