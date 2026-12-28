import { act, renderHook } from '@testing-library/react'
import { usePlaceholderEditing } from '../usePlaceholderEditing'
import { createTestEditor, type TestEditorHandle } from '../../../../test-support/createTestEditor'
import type { EntityMap } from '../../../../shared/types'

describe('usePlaceholderEditing: Leseposition', () => {
  let handle: TestEditorHandle

  beforeEach(() => {
    handle = createTestEditor()
    handle.insertChip(1, {
      entityId: 'ort-1',
      type: 'ORT',
      number: 1,
      source: 'ner',
      original: 'Seewil'
    })
    handle.setSelection(1, 1)
    document.body.append(handle.editor.view.dom)
    window.api = {
      blocklist: { add: vi.fn().mockResolvedValue({ id: 'b1' }), delete: vi.fn() }
    } as unknown as typeof window.api
  })

  afterEach(() => {
    handle.destroy()
  })

  it.each([
    ['Rückgängig', 'handleBatchRemove', ['ort-1']],
    ['Typ ändern', 'handleChipChangeType', ['ort-1', 'PERSON']],
    ['Zur Sperrliste hinzufügen', 'handleChipAddToBlocklist', ['ort-1', 'Seewil', 'ORT']]
  ] as const)('%s nimmt den Fokus, ohne zum Cursor zu scrollen', async (_name, action, args) => {
    const { editor } = handle
    const entityMap: EntityMap = {
      'ort-1': { original: 'Seewil', placeholder: '[ORT 1]', type: 'ORT', source: 'ner' }
    }
    const { result } = renderHook(() =>
      usePlaceholderEditing({
        editorRef: { current: editor },
        entityMapRef: { current: entityMap },
        updateEntityMap: vi.fn(),
        isReadOnly: () => false
      })
    )
    const scrolled = vi.fn(() => true)
    editor.setOptions({ editorProps: { handleScrollToSelection: scrolled } })
    const before = editor.state.doc

    await act(async () => {
      await (result.current[action] as (...a: readonly string[]) => unknown)(...args)
    })
    await vi.waitFor(() => expect(editor.view.hasFocus()).toBe(true))
    await new Promise((resolve) => requestAnimationFrame(resolve))

    expect(editor.state.doc.eq(before)).toBe(false)
    expect(scrolled).not.toHaveBeenCalled()
  })
})
