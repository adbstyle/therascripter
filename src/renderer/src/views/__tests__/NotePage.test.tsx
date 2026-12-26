import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import NotePage from '../NotePage'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { makeDossierRef } from '../../test/dossierFixtures'
import { makeNote } from '../../test/noteFixtures'
import { resetNoteDrafts } from '../../stores/noteDrafts'
import type { Note } from '../../../../shared/types/Note'

const onBack = vi.fn()

function renderNote(note: Note | null) {
  const user = userEvent.setup()
  window.api = createMockApi({ notes: { get: vi.fn().mockResolvedValue(note) } })
  renderWithProviders(<NotePage noteId="n1" onBack={onBack} onOpenDossier={vi.fn()} />, {
    route: { kind: 'note', noteId: 'n1' }
  })
  return { user }
}

beforeEach(() => {
  resetNoteDrafts()
  onBack.mockClear()
})

describe('NotePage (#265)', () => {
  it('speichert beim Verlassen des Felds und zeigt Platzhalter unverändert', async () => {
    const { user } = renderNote(makeNote({ text: 'Mit [PERSON 1] gesprochen' }))
    const text = await screen.findByLabelText('Text der Notiz')
    expect(text).toHaveValue('Mit [PERSON 1] gesprochen')
    await user.type(text, '.')
    await user.tab()
    await waitFor(() =>
      expect(window.api.notes.save).toHaveBeenCalledWith({
        id: 'n1',
        text: 'Mit [PERSON 1] gesprochen.',
        baseRev: 2
      })
    )
    expect(await screen.findByText('Gespeichert')).toBeInTheDocument()
  })

  it.each(['Meine Fassung behalten', 'Geänderte Fassung übernehmen'])(
    'gibt nach «%s» den Fokus ans Textfeld zurück',
    async (choice) => {
      const { user } = renderNote(makeNote())
      vi.mocked(window.api.notes.save).mockResolvedValueOnce({
        ok: false,
        reason: 'conflict',
        note: makeNote({ text: 'KI', rev: 5 })
      })
      const text = await screen.findByLabelText('Text der Notiz')
      await user.type(text, '.')
      await user.tab()
      await user.click(await screen.findByRole('button', { name: choice }))
      expect(text).toHaveFocus()
    }
  )

  it('kopiert den Text (AK 7)', async () => {
    const { user } = renderNote(makeNote())
    await user.click(await screen.findByRole('button', { name: 'Text kopieren' }))
    expect(await navigator.clipboard.readText()).toBe('Verlauf Januar\nZweite Zeile')
    expect(await screen.findByText('Text kopiert')).toBeInTheDocument()
  })

  it('löscht nach Rückfrage und nennt das Patientendossier (AK 5)', async () => {
    const { user } = renderNote(makeNote({ dossiers: [makeDossierRef()] }))
    await user.click(await screen.findByRole('button', { name: 'Notiz löschen' }))
    const dialog = screen.getByRole('dialog', { name: 'Notiz löschen?' })
    expect(dialog).toHaveTextContent('Die Notiz wird endgültig gelöscht.')
    expect(dialog).toHaveTextContent('Verschwindet aus dem Patientendossier:')
    const buttons = screen.getAllByRole('button', { name: 'Notiz löschen' })
    await user.click(buttons[buttons.length - 1])
    await waitFor(() => expect(window.api.notes.delete).toHaveBeenCalledWith('n1'))
    expect(onBack).toHaveBeenCalled()
  })

  it('meldet eine Notiz, die es nicht mehr gibt', async () => {
    renderNote(null)
    expect(await screen.findByText('Diese Notiz gibt es nicht mehr.')).toBeInTheDocument()
  })
})
