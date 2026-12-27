import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditableSessionTitle } from '../EditableSessionTitle'
import { createMockApi } from '../../../test/mockApi'

describe('EditableSessionTitle — Esc', () => {
  const windowKeydown = vi.fn()

  beforeEach(() => {
    window.api = createMockApi()
    window.addEventListener('keydown', windowKeydown)
  })
  afterEach(() => {
    window.removeEventListener('keydown', windowKeydown)
    windowKeydown.mockReset()
  })

  it('bricht nur die Bearbeitung ab und erreicht den Editor (window) nicht', async () => {
    const user = userEvent.setup()
    render(
      <EditableSessionTitle
        onCommit={(next) => window.api.summary.updateTitle('s1', next)}
        title="Erstgespräch"
        fallback="Ohne Titel"
      />
    )
    const heading = document.querySelector('h2') as HTMLElement
    expect(heading).toHaveTextContent('Erstgespräch')
    await user.click(heading)
    await user.keyboard(' neu')
    windowKeydown.mockReset()

    await user.keyboard('{Escape}')

    expect(windowKeydown).not.toHaveBeenCalled()
    expect(heading).toHaveTextContent('Erstgespräch')
    expect(heading).not.toHaveFocus()
    expect(window.api.summary.updateTitle).not.toHaveBeenCalled()
  })
})

describe('EditableSessionTitle — Änderung von aussen (#263)', () => {
  beforeEach(() => {
    window.api = createMockApi()
  })
  const heading = (): HTMLElement => document.querySelector('h2') as HTMLElement
  const title = (value: string): React.JSX.Element => (
    <EditableSessionTitle
      onCommit={(next) => window.api.summary.updateTitle('s1', next)}
      title={value}
      fallback="Ohne Titel"
    />
  )

  it('mit Fokus ohne Entwurf: nachführen, Verlassen schreibt nichts', async () => {
    const user = userEvent.setup()
    const { rerender } = render(title('Alt'))
    await user.click(heading())
    rerender(title('Neu'))
    expect(heading()).toHaveTextContent('Neu')
    await user.tab()
    expect(window.api.summary.updateTitle).not.toHaveBeenCalled()
  })

  it('ein Entwurf bleibt und gewinnt beim Verlassen', async () => {
    const user = userEvent.setup()
    const { rerender } = render(title('Alt'))
    await user.click(heading())
    heading().textContent = 'Entwurf'
    rerender(title('Neu'))
    expect(heading()).toHaveTextContent('Entwurf')
    await user.tab()
    expect(window.api.summary.updateTitle).toHaveBeenCalledWith('s1', 'Entwurf')
  })
})
