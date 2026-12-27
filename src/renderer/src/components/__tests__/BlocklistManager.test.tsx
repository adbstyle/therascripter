import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BlocklistManager from '../BlocklistManager'
import { createMockApi } from '../../test/mockApi'

beforeEach(() => {
  window.api = createMockApi()
})

const entry = {
  id: '1',
  term: 'Lindenhof',
  placeholderType: 'ORT',
  createdAt: '2026-12-01T10:00:00.000Z'
}

describe('BlocklistManager', () => {
  it('nennt ohne Begriffe die Zahl und den Leertext', async () => {
    render(<BlocklistManager />)
    expect(await screen.findByText('Noch keine Begriffe vorhanden.')).toBeInTheDocument()
    expect(screen.getByText('0 Begriffe')).toBeInTheDocument()
    expect(screen.getByText(/wählen «Auf Sperrliste setzen»/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Begriff hinzufügen' }))
    expect(screen.getByRole('dialog', { name: 'Begriff hinzufügen' })).toBeInTheDocument()
  })

  it('bearbeitet und löscht einen Begriff', async () => {
    window.api.blocklist.list = vi.fn().mockResolvedValue([entry])
    const user = userEvent.setup()
    render(<BlocklistManager />)
    expect(await screen.findByText('1 Begriff')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Lindenhof bearbeiten' }))
    expect(screen.getByRole('dialog', { name: 'Begriff bearbeiten' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))

    await user.click(screen.getByRole('button', { name: 'Lindenhof löschen' }))
    const dialog = screen.getByRole('dialog', { name: 'Begriff löschen' })
    expect(dialog).toHaveTextContent('«Lindenhof» aus der Sperrliste entfernen?')
    await user.click(within(dialog).getByRole('button', { name: 'Löschen' }))
    expect(window.api.blocklist.delete).toHaveBeenCalledWith('1')
    expect(await screen.findByText('0 Begriffe')).toBeInTheDocument()
  })

  it('gibt nach Esc im Dialog den Fokus an den Knopf zurück', async () => {
    const user = userEvent.setup()
    render(<BlocklistManager />)
    await screen.findByText('0 Begriffe')

    const add = screen.getByRole('button', { name: 'Begriff hinzufügen' })
    await user.click(add)
    expect(screen.getByRole('textbox', { name: 'Begriff' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(add).toHaveFocus()
  })
})
