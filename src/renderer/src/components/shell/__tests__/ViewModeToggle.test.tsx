import { describe, it, expect, vi, afterEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import TitleBar from '../TitleBar'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi } from '../../../test/mockApi'
import { getViewMode, _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'

function renderWith(initial: string) {
  const set = vi.fn().mockResolvedValue(undefined)
  window.api = createMockApi({
    viewMode: { initial, set } as unknown as typeof window.api.viewMode
  })
  _resetViewModeStoreForTests()
  renderWithProviders(<TitleBar />)
  return set
}

/** Issue #203 AK 1, AK 2 — the view switch in the title bar, present in every view of the app. */
describe('ViewModeToggle', () => {
  afterEach(() => _resetViewModeStoreForTests())

  it('names both views and marks the active one', () => {
    renderWith('pseudonymized')
    const group = screen.getByRole('group', { name: 'Ansicht' })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pseudonymisiert' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Klartext' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('shows the hat with glasses on the pseudonymized button', () => {
    renderWith('pseudonymized')
    const button = screen.getByRole('button', { name: 'Pseudonymisiert' })
    expect(button.querySelector('svg.lucide-hat-glasses')).not.toBeNull()
  })

  it('switches by click and saves the choice', async () => {
    const set = renderWith('pseudonymized')
    await userEvent.click(screen.getByRole('button', { name: 'Klartext' }))
    expect(getViewMode()).toBe('plain')
    expect(set).toHaveBeenCalledWith('plain')
    expect(screen.getByRole('button', { name: 'Klartext' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('is operable by keyboard', async () => {
    renderWith('plain')
    const user = userEvent.setup()
    // Erst der Seitenleisten-Knopf; ‹ › sind ohne Verlauf deaktiviert (Epic #192)
    await user.tab()
    expect(screen.getByRole('button', { name: 'Seitenleiste' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Pseudonymisiert' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(getViewMode()).toBe('pseudonymized')
  })

  it('shows icons only, names them in the tooltip', () => {
    renderWith('pseudonymized')
    for (const name of ['Pseudonymisiert', 'Klartext']) {
      const button = screen.getByRole('button', { name })
      expect(button.textContent).toBe('')
      expect(button).toHaveAttribute('data-tooltip', name)
      expect(button).not.toHaveAttribute('title')
    }
  })

  it('is not shown while the sidebar is collapsed', () => {
    window.api = createMockApi()
    renderWithProviders(<TitleBar sidebarOpen={false} />)
    expect(screen.queryByRole('group', { name: 'Ansicht' })).not.toBeInTheDocument()
  })

  it('stays clickable inside the window drag region', () => {
    renderWith('pseudonymized')
    expect(screen.getByRole('group', { name: 'Ansicht' })).toHaveClass('titlebar-no-drag')
  })
})
