import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { SidePanelFrame } from '../SidePanelFrame'
import { createMockApi } from '../../../test/mockApi'

describe('SidePanelFrame', () => {
  beforeEach(() => {
    window.api = createMockApi()
  })

  it.each([false, true])('lässt am Rahmen das Fenster ziehen (Überlagerung: %s)', (overlay) => {
    render(
      <SidePanelFrame isOpen overlay={overlay}>
        Inhalt
      </SidePanelFrame>
    )
    const panel = screen.getByRole('complementary', { name: 'Übersicht' })
    expect(panel.parentElement).not.toHaveClass('titlebar-no-drag')
    expect(screen.getByRole('separator')).toHaveClass('titlebar-no-drag')
  })

  it('setzt in der Überlagerung den Schliessen-Knopf in die Tab-Zeile', () => {
    render(
      <SidePanelFrame isOpen overlay>
        Inhalt
      </SidePanelFrame>
    )
    const close = screen.getByRole('button', { name: 'Übersicht schliessen' })
    expect(close).toHaveClass('titlebar-no-drag', 'h-8', 'w-8')
    expect(close.parentElement).toHaveClass('absolute', 'h-11')
    expect(screen.getByRole('complementary')).toHaveClass('[--tabs-end:44px]')
  })
})
