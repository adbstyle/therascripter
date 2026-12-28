import { describe, it, expect, vi, afterEach } from 'vitest'
import type { TipTapInlineNode } from '../../../../shared/types/TipTapDocument'
import { chipSpots, clearChipSpots, stepChipSpot } from '../chipSpots'
import { createTestEditor, type TestEditorHandle } from '../../../../test-support/createTestEditor'

const chip = (entityId: string): TipTapInlineNode => ({
  type: 'placeholderChip',
  attrs: { entityId, type: 'PERSON', number: 1, source: 'ner', original: 'Anna' }
})
const text = (value: string): TipTapInlineNode => ({ type: 'text', text: value })

let handle: TestEditorHandle
afterEach(() => handle.destroy())

function open(): TestEditorHandle {
  handle = createTestEditor({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [chip('a'), text(' und '), chip('b'), text(' und '), chip('a'), chip('a')]
      }
    ]
  })
  return handle
}

const step = (entityId: string, delta: 1 | -1 = 1): void => {
  const { view } = handle.editor
  view.dispatch(stepChipSpot(handle.editor.state, entityId, delta))
}
const spots = () => chipSpots(handle.editor.state)

describe('chipSpots', () => {
  it('steps through one entity and wraps around', () => {
    open()
    step('a')
    expect(spots()).toMatchObject({ entityId: 'a', active: 0 })
    expect(spots()?.positions).toHaveLength(3)
    step('a', -1)
    expect(spots()?.active).toBe(2)
    step('a')
    expect(spots()?.active).toBe(0)
  })

  it('starts another entity at its first place, backwards at its last', () => {
    open()
    step('a')
    step('b')
    expect(spots()).toMatchObject({ entityId: 'b', active: 0 })
    step('a', -1)
    expect(spots()?.active).toBe(2)
  })

  it('marks places without emitting an update', () => {
    open()
    const onUpdate = vi.fn()
    handle.editor.on('update', onUpdate)
    step('a')
    expect(handle.editor.view.dom.querySelectorAll('.chip-spot')).toHaveLength(3)
    expect(handle.editor.view.dom.querySelectorAll('.chip-spot-active')).toHaveLength(1)
    handle.editor.view.dispatch(clearChipSpots(handle.editor.state))
    expect(handle.editor.view.dom.querySelector('.chip-spot')).toBeNull()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('keeps the active place through edits and moves on when it is deleted', () => {
    open()
    step('a')
    step('a')
    const second = spots()!.positions[1]
    handle.insertText(1, 'x')
    expect(spots()?.positions[spots()!.active]).toBe(second + 1)
    handle.editor.commands.deleteRange({ from: second + 1, to: second + 2 })
    expect(spots()).toMatchObject({ active: 1 })
    expect(spots()?.positions).toHaveLength(2)
    const last = spots()!.positions[1]
    handle.editor.commands.deleteRange({ from: last, to: last + 1 })
    expect(spots()).toMatchObject({ active: 0 })
  })

  it('ends when the last place is gone', () => {
    open()
    step('b')
    const pos = spots()!.positions[0]
    handle.editor.commands.deleteRange({ from: pos, to: pos + 1 })
    expect(spots()).toBeNull()
  })
})
