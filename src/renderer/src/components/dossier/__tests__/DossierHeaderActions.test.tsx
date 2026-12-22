import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import AppShell from '../../shell/AppShell'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi } from '../../../test/mockApi'
import { makeDossier } from '../../../test/dossierFixtures'
import { setViewMode } from '../../../viewMode/viewModeStore'
import { resetDossierDrafts } from '../../../stores/dossierDrafts'
import { registerPendingEditsFlusher } from '../../../services/pendingEdits'
import type { ViewMode } from '../../../../../shared/types/ViewMode'

/** Issue #247 — das Patientendossier als Markdown-Datei, aus dem Kopf der Dossier-Seite. */

const PSEUDO = 'Pseudonymisiert als Datei kopieren'
const PLAIN = 'Klartext als Datei kopieren'
const exportFile = vi.fn()

async function open(mode: ViewMode, name: string): Promise<HTMLElement> {
  act(() => setViewMode(mode))
  renderWithProviders(<AppShell />, { route: { kind: 'dossier', dossierId: 'd1' } })
  return screen.findByRole('button', { name })
}

beforeEach(() => {
  exportFile.mockReset().mockResolvedValue(undefined)
  window.api = createMockApi({
    dossiers: {
      get: vi.fn().mockResolvedValue(makeDossier()),
      exportMarkdownFile: exportFile
    }
  })
})

afterEach(() => {
  act(() => setViewMode('pseudonymized'))
  resetDossierDrafts()
})

describe('DossierHeaderActions — als Datei kopieren (#247)', () => {
  it.each([
    ['pseudonymized', PSEUDO, false],
    ['plain', PLAIN, true]
  ] as const)('%s: exportiert die gewählte Ansicht und meldet Erfolg', async (mode, name, warn) => {
    const button = await open(mode, name)
    expect(button.textContent).toBe('')
    expect(button.className.includes('bg-warning-bg')).toBe(warn)
    fireEvent.click(button)
    expect(await screen.findByText('Datei in Zwischenablage kopiert')).toBeInTheDocument()
    expect(exportFile).toHaveBeenCalledExactlyOnceWith('d1', mode)
  })

  it('speichert ausstehende Eingaben zuerst; ein Doppelklick exportiert einmal', async () => {
    let saved: () => void = () => undefined
    const unregister = registerPendingEditsFlusher(
      () => new Promise<void>((resolve) => (saved = resolve))
    )
    const button = await open('pseudonymized', PSEUDO)
    fireEvent.click(button)
    fireEvent.click(button)
    expect(exportFile).not.toHaveBeenCalled()
    saved()
    await waitFor(() => expect(exportFile).toHaveBeenCalledTimes(1))
    unregister()
  })

  it('exportiert nicht, solange sichtbare Stammdaten nicht gespeichert werden konnten', async () => {
    const update = vi.fn().mockRejectedValueOnce(new Error('disk full'))
    window.api.dossiers.update = update
    const button = await open('pseudonymized', PSEUDO)
    fireEvent.change(await screen.findByLabelText('Medikation'), { target: { value: 'Neu 10 mg' } })
    fireEvent.click(button)
    expect(
      await screen.findByText('Kopieren fehlgeschlagen: Stammdaten sind nicht gespeichert')
    ).toBeInTheDocument()
    expect(exportFile).not.toHaveBeenCalled()

    update.mockResolvedValue({ ok: true, dossier: makeDossier(), duplicates: [] })
    fireEvent.change(screen.getByLabelText('Medikation'), { target: { value: 'Neu 20 mg' } })
    fireEvent.click(button)
    await waitFor(() => expect(exportFile).toHaveBeenCalledTimes(1))
    expect(update).toHaveBeenLastCalledWith('d1', { medication: 'Neu 20 mg' })
  })

  it('meldet einen Fehlschlag', async () => {
    exportFile.mockRejectedValueOnce(new Error('unreadable'))
    fireEvent.click(await open('pseudonymized', PSEUDO))
    expect(await screen.findByText('Kopieren fehlgeschlagen')).toBeInTheDocument()
  })
})
