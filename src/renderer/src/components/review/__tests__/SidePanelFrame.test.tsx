import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { SidePanelFrame } from '../SidePanelFrame'
import { createMockApi } from '../../../test/mockApi'

describe('SidePanelFrame', () => {
  beforeEach(() => {
    window.api = createMockApi()
  })

  it.each([false, true])(
    'ist vom Ziehen des Fensters ausgenommen (Überlagerung: %s)',
    (overlay) => {
      render(
        <SidePanelFrame isOpen overlay={overlay}>
          Inhalt
        </SidePanelFrame>
      )
      const panel = screen.getByRole('complementary', { name: 'Übersicht' })
      expect(panel.parentElement).toHaveClass('titlebar-no-drag')
    }
  )
})
