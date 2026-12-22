import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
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

const props = {
  node: { attrs: { speaker: 'A', label: 'Person A' } }
} as unknown as Parameters<typeof SpeakerLabelView>[0]

function setup(names: SpeakerNames) {
  const openPicker = vi.fn()
  render(
    <SpeakerContext.Provider value={{ names, openPicker }}>
      <SpeakerLabelView {...props} />
    </SpeakerContext.Provider>
  )
  return openPicker
}

afterEach(() => _resetViewModeStoreForTests())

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
