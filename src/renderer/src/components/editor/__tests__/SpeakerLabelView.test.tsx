import { describe, it, expect, vi, afterEach } from 'vitest'
import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SpeakerLabelView } from '../SpeakerLabelView'
import { SpeakerContext } from '../../../contexts/SpeakerContext'
import { getViewModeStore, _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'
import type { SpeakerNames } from '../../../../../shared/types/Speakers'

interface MockNodeViewWrapperProps {
  children?: React.ReactNode
  as?: React.ElementType
  className?: string
}

// Tiptap's NodeViewWrapper relies on context from the editor.
vi.mock('@tiptap/react', () => ({
  NodeViewWrapper: ({ children, as: As = 'span', className }: MockNodeViewWrapperProps) => (
    <As className={className}>{children}</As>
  )
}))

const selection = { empty: true }
const setTextSelection = vi.fn()
const props = {
  node: { attrs: { speaker: 'A', label: 'Person A' }, nodeSize: 1 },
  getPos: () => 4,
  editor: { state: { selection }, commands: { setTextSelection } }
} as unknown as Parameters<typeof SpeakerLabelView>[0]

function setup(names: SpeakerNames, automaticKeys: string[] = []) {
  const openPicker = vi.fn()
  render(
    <SpeakerContext.Provider value={{ names, automaticKeys, openPicker }}>
      <SpeakerLabelView {...props} />
    </SpeakerContext.Provider>
  )
  return openPicker
}

afterEach(() => {
  selection.empty = true
  setTextSelection.mockClear()
  _resetViewModeStoreForTests()
})

describe('SpeakerLabelView', () => {
  it('is plain text without a context', () => {
    render(<SpeakerLabelView {...props} />)
    expect(screen.getByText('Person A')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the assigned name and says what the button does', () => {
    setup({ A: 'Klient:in 1' })
    const button = screen.getByRole('button', { name: 'Sprecher Klient:in 1, zuordnen' })
    expect(button).toHaveTextContent('Klient:in 1')
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
  })

  it('shows the stored label for an unassigned speaker', () => {
    setup({ B: 'Klient:in 1' })
    expect(screen.getByRole('button', { name: 'Sprecher Person A, zuordnen' })).toHaveTextContent(
      'Person A'
    )
  })

  it('names an assignment made by the app as automatic', () => {
    setup({ A: 'Klient:in 1' }, ['A'])
    expect(
      screen.getByRole('button', { name: 'Sprecher Klient:in 1, automatisch, zuordnen' })
    ).toHaveTextContent(/^Klient:in 1$/)
  })

  it('puts the caret behind the name before the picker opens', async () => {
    const openPicker = setup({})
    await userEvent.setup().click(screen.getByRole('button'))
    expect(setTextSelection).toHaveBeenCalledExactlyOnceWith(5)
    expect(setTextSelection.mock.invocationCallOrder[0]).toBeLessThan(
      openPicker.mock.invocationCallOrder[0]
    )
  })

  const prevented = (init: KeyboardEventInit): boolean => {
    const event = createEvent.keyDown(screen.getByRole('button'), init)
    fireEvent(screen.getByRole('button'), event)
    return event.defaultPrevented
  }

  it.each<KeyboardEventInit>([
    { key: 'x' },
    { key: 'X', shiftKey: true },
    { key: '@', altKey: true },
    { key: 'Dead', altKey: true },
    { key: 'Backspace' },
    { key: 'Backspace', metaKey: true },
    { key: 'Delete' },
    { key: 'h', ctrlKey: true },
    { key: 'x', metaKey: true },
    { key: 'v', metaKey: true },
    { key: 'V', metaKey: true, shiftKey: true }
  ])('keeps the document unchanged on %o', (init) => {
    setup({})
    expect(prevented(init)).toBe(true)
  })

  it.each<KeyboardEventInit>([
    { key: 'Tab' },
    { key: 'Escape' },
    { key: 'ArrowRight' },
    { key: 'c', metaKey: true },
    { key: 'k', metaKey: true },
    { key: '[', metaKey: true },
    { key: 's', metaKey: true, ctrlKey: true }
  ])('leaves %o to the app', (init) => {
    setup({})
    expect(prevented(init)).toBe(false)
  })

  it.each<KeyboardEventInit>([
    { key: 'Backspace' },
    { key: 'Delete' },
    { key: 'x' },
    { key: 'Dead', altKey: true },
    { key: 'h', ctrlKey: true },
    { key: 'x', metaKey: true },
    { key: 'v', metaKey: true }
  ])('lets %o edit a text selection', (init) => {
    setup({})
    selection.empty = false
    expect(prevented(init)).toBe(false)
  })

  it.each(['Enter', ' '])('opens the picker with a text selection too: «%s»', (key) => {
    const openPicker = setup({})
    selection.empty = false
    expect(prevented({ key })).toBe(true)
    expect(openPicker).toHaveBeenCalledOnce()
  })

  it.each(['pseudonymized', 'plain'] as const)(
    '%s view: click, Enter and Space open the picker at the label',
    async (mode) => {
      getViewModeStore().set(mode)
      const openPicker = setup({})
      const user = userEvent.setup()
      const button = screen.getByRole('button')

      await user.click(button)
      await user.keyboard('{Enter}')
      await user.keyboard(' ')

      expect(openPicker.mock.calls).toEqual([
        ['A', button],
        ['A', button],
        ['A', button]
      ])
    }
  )
})
