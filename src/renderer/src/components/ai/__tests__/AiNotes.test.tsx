import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiNotes } from '../AiNotes'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../../test/mockApi'
import { _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'
import type { AiNote } from '../../../../../shared/types/AiNote'

const note = (overrides: Partial<AiNote> = {}): AiNote => ({
  id: 'n1',
  text: '[PERSON 1] wirkt ruhiger.\n**fett** <img src=x onerror=alert(1)>',
  createdAt: new Date(2026, 11, 26, 14, 5).toISOString(),
  links: 1,
  ...overrides
})

const NAME = 'KI-Notiz vom 26.12.2026, 14:05'

function renderNotes(list = vi.fn().mockResolvedValue([note()]), deleteNote = vi.fn()) {
  deleteNote.mockResolvedValue(undefined)
  window.api = createMockApi({ ai: { notes: list, deleteNote } })
  const view = renderWithProviders(<AiNotes target={{ sessionId: 's1' }} />)
  return { ...view, list, deleteNote, user: userEvent.setup() }
}

beforeEach(() => _resetViewModeStoreForTests())
afterEach(() => _resetViewModeStoreForTests())

describe('AiNotes (#265)', () => {
  it('ohne Notizen erscheint nichts', async () => {
    const { list } = renderNotes(vi.fn().mockResolvedValue([]))
    await waitFor(() => expect(list).toHaveBeenCalledWith({ sessionId: 's1' }))
    expect(screen.queryByRole('region', { name: 'KI-Notizen' })).not.toBeInTheDocument()
  })

  it('AK 3: als KI-Inhalt mit Datum, der Text wörtlich und nicht bearbeitbar', async () => {
    renderNotes()
    const region = await screen.findByRole('region', { name: 'KI-Notizen' })
    expect(within(region).getByText(/Von einer KI-Anwendung geschrieben/)).toBeInTheDocument()
    expect(region.querySelector('details')).not.toHaveAttribute('open')
    expect(region.querySelector('summary')).toHaveTextContent(NAME)
    expect(region.querySelector('details p')!.textContent).toBe(note().text)
    expect(region.querySelector('img, strong, a')).toBeNull()
    expect(within(region).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('PC 1: auch in der Klartext-Ansicht bleiben die Platzhalter', async () => {
    window.api = createMockApi({ viewMode: { initial: 'plain' } })
    _resetViewModeStoreForTests()
    renderNotes()
    const region = await screen.findByRole('region', { name: 'KI-Notizen' })
    expect(region.querySelector('details p')!.textContent).toContain('[PERSON 1]')
  })

  it('lädt auf beide Änderungen nach (AK 2)', async () => {
    const { list } = renderNotes()
    await screen.findByRole('region', { name: 'KI-Notizen' })
    await act(async () => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await act(async () => emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] }))
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('AK 4: löscht nach Bestätigung, meldet es und setzt den Fokus', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce([note({ links: 3 }), note({ id: 'n2' })])
      .mockResolvedValue([note({ id: 'n2' })])
    const { user, deleteNote } = renderNotes(list)
    await user.click((await screen.findAllByRole('button', { name: `${NAME} löschen` }))[0])
    const dialog = screen.getByRole('dialog', { name: 'KI-Notiz löschen?' })
    expect(dialog).toHaveTextContent('Die Notiz vom 26.12.2026, 14:05 wird endgültig gelöscht.')
    expect(dialog).toHaveTextContent(
      'Sie ist mit insgesamt 3 Einträgen und Patientendossiers verknüpft und verschwindet überall.'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Notiz löschen' }))

    expect(deleteNote).toHaveBeenCalledWith('n1')
    expect(await screen.findByText('KI-Notiz gelöscht')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'KI-Notizen' })).toHaveFocus())
  })

  it('Abbrechen löscht nicht; ein Fehler wird gemeldet', async () => {
    const deleteNote = vi.fn()
    const { user } = renderNotes(undefined, deleteNote)
    await user.click(await screen.findByRole('button', { name: `${NAME} löschen` }))
    expect(screen.getByRole('dialog')).not.toHaveTextContent('insgesamt')
    await user.keyboard('{Escape}')
    expect(deleteNote).not.toHaveBeenCalled()

    deleteNote.mockRejectedValue(new Error('x'))
    await user.click(screen.getByRole('button', { name: `${NAME} löschen` }))
    await user.click(screen.getByRole('button', { name: 'Notiz löschen' }))
    expect(
      await screen.findByText(
        'Die KI-Notiz konnte nicht gelöscht werden. Bitte versuchen Sie es erneut.'
      )
    ).toBeInTheDocument()
  })

  it('Ladefehler mit neuem Versuch', async () => {
    const list = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue([note()])
    const { user } = renderNotes(list)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die KI-Notizen konnten nicht geladen werden.'
    )
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('button', { name: `${NAME} löschen` })).toBeInTheDocument()
  })
})
