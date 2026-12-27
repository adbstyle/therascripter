import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useNavigation } from '../../navigation/navigation'
import { useWorkspaceActions } from '../workspaceActions'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi, makeSession } from '../../test/mockApi'
import type { Route } from '../../navigation/routes'

const sessions = ['p1', 'p2'].map((id) => makeSession({ id, type: 'pdf', status: 'queued' }))

function Probe({ dossierId }: { dossierId?: string }): React.JSX.Element {
  const { route, anchorId, navigate } = useNavigation()
  const { importPdfs } = useWorkspaceActions()
  return (
    <>
      <p data-testid="route">{`${route.kind} ${anchorId ?? ''}`.trim()}</p>
      <button
        onClick={() =>
          void importPdfs(['/tmp/a.pdf', '/tmp/b.pdf'], { dossierId, dossierName: 'Hofer' })
        }
      >
        importieren
      </button>
      <button onClick={() => navigate({ kind: 'dossiers' })}>weiter</button>
    </>
  )
}

async function importFrom(
  route: Route,
  dossierId?: string,
  unassigned: string[] = []
): Promise<void> {
  window.api.import.pdf = vi.fn().mockResolvedValue({
    sessions,
    unassigned: unassigned.map((sessionId) => ({ sessionId, title: sessionId })),
    failed: []
  })
  renderWithProviders(<Probe dossierId={dossierId} />, { route })
  await userEvent.click(screen.getByText('importieren'))
  await waitFor(() => expect(window.api.import.pdf).toHaveBeenCalled())
}

const current = (): string | null => screen.getByTestId('route').textContent

beforeEach(() => {
  window.api = createMockApi()
})

describe('importPdfs — Sprung zur neuen Karte', () => {
  const settings: Route = { kind: 'settings', subpage: null }
  const dossier: Route = { kind: 'dossier', dossierId: 'd1' }

  it('führt ohne Dossier zur neuesten Karte unter «Einträge»', async () => {
    await importFrom(settings)
    await waitFor(() => expect(current()).toBe('sessions p2'))
  })

  it('bleibt nach der Zuordnung auf der Seite des Dossiers', async () => {
    await importFrom(dossier, 'd1', ['p2'])
    expect(current()).toBe('dossier')
  })

  it('führt zu «Einträge», wenn kein PDF zugeordnet werden konnte', async () => {
    await importFrom(dossier, 'd1', ['p1', 'p2'])
    await waitFor(() => expect(current()).toBe('sessions p2'))
  })

  it('bewegt nichts, solange ein Dialog offen ist', async () => {
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    try {
      await importFrom(settings)
      expect(current()).toBe('settings')
    } finally {
      dialog.remove()
    }
  })

  it('bewegt nichts, wenn der User während des Imports weitergegangen ist', async () => {
    let finish: () => void = () => undefined
    window.api.import.pdf = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<typeof window.api.import.pdf>>>((resolve) => {
          finish = () => resolve({ sessions, unassigned: [], failed: [] })
        })
    )
    renderWithProviders(<Probe />, { route: settings })
    await userEvent.click(screen.getByText('importieren'))
    await userEvent.click(screen.getByText('weiter'))
    await act(async () => finish())
    expect(current()).toBe('dossiers')
  })

  async function importResult(route: Route, ids: string[]): Promise<void> {
    window.api.import.pdf = vi.fn().mockResolvedValue({
      sessions: sessions.filter((session) => ids.includes(session.id)),
      unassigned: [],
      failed: [{ title: 'b', reason: 'defekt' }]
    })
    renderWithProviders(<Probe />, { route })
    await userEvent.click(screen.getByText('importieren'))
    await waitFor(() => expect(window.api.import.pdf).toHaveBeenCalled())
  }

  it('führt bei einem Teilfehler zum letzten gelungenen PDF', async () => {
    await importResult(settings, ['p1'])
    await waitFor(() => expect(current()).toBe('sessions p1'))
  })

  it('bewegt nichts, wenn alle PDFs gescheitert sind', async () => {
    await importResult(settings, [])
    expect(current()).toBe('settings')
  })

  it('hebt die neue Karte auch hervor, wenn «Einträge» schon offen ist', async () => {
    await importFrom({ kind: 'sessions' })
    await waitFor(() => expect(current()).toBe('sessions p2'))
  })
})
