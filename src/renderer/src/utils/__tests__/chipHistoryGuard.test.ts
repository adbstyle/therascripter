import { describe, it, expect, afterEach } from 'vitest'
import { Editor } from '@tiptap/core'
import { NOTE_EXTENSIONS } from '../../extensions/noteExtensions'
import { applyExternalDocument } from '../applyExternalDocument'
import { createChipHistoryGuard } from '../chipHistoryGuard'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'

const line = (original: string): TipTapDocument['content'][number] => ({
  type: 'paragraph',
  content: [
    {
      type: 'placeholderChip',
      attrs: { entityId: 'person-1', type: 'PERSON', number: 1, source: 'ner', original }
    }
  ]
})

let editor: Editor
afterEach(() => editor.destroy())

/** Zeile mit Platzhalter löschen, dann eine Fassung mit derselben Kennung übernehmen. */
function deleteAndApply(next: string): void {
  const guard = createChipHistoryGuard()
  editor = new Editor({
    extensions: NOTE_EXTENSIONS,
    content: {
      type: 'doc',
      content: [line('Anna'), { type: 'paragraph', content: [{ type: 'text', text: 'x' }] }]
    },
    onUpdate: ({ transaction }) => guard.remember(transaction.before)
  })
  editor.commands.deleteRange({ from: 0, to: editor.state.doc.child(0).nodeSize })
  const before = editor.state.doc
  applyExternalDocument(editor, { type: 'doc', content: [line(next)] })
  guard.afterExternal(editor, before)
}

describe('createChipHistoryGuard', () => {
  it('verwirft den Verlauf, wenn die Kennung an jemand anderen ging', () => {
    deleteAndApply('Beat')
    expect(editor.can().undo()).toBe(false)
  })

  it('behält ihn, wenn dieselbe Angabe die Kennung wieder bekommt', () => {
    deleteAndApply('Anna')
    expect(editor.can().undo()).toBe(true)
  })
})
