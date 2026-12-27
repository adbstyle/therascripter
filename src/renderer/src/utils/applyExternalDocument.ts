import type { Editor } from '@tiptap/core'
import type { TipTapDocument } from '../../../shared/types/TipTapDocument'

/**
 * Eine ausserhalb des Editors geänderte Fassung (#263) als Differenz übernehmen:
 * Cursor, Bildlauf und Rückgängig-Verlauf bleiben, Cmd+Z holt nur eigene
 * Eingaben zurück, und nichts wird erneut gespeichert.
 * false: Der Editor zeigt diese Fassung schon.
 */
export function applyExternalDocument(editor: Editor, document: TipTapDocument): boolean {
  const { state } = editor
  const next = state.schema.nodeFromJSON(document)
  const start = state.doc.content.findDiffStart(next.content)
  if (start === null) return false
  let { a: end, b: nextEnd } = state.doc.content.findDiffEnd(next.content)!
  const overlap = start - Math.min(end, nextEnd)
  if (overlap > 0) {
    end += overlap
    nextEnd += overlap
  }
  editor.view.dispatch(
    state.tr
      .replace(start, end, next.slice(start, nextEnd))
      .setMeta('preventUpdate', true)
      .setMeta('addToHistory', false)
  )
  return true
}
