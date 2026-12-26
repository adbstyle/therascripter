import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiSettings from '../AiSettings'
import { renderWithProviders } from '../../../test/renderWithProviders'
import {
  createMockApi,
  emitApiEvent,
  makeAiConnection,
  makeAiOverview,
  makeAiRequest
} from '../../../test/mockApi'
import type { AiAppState, AiOverview } from '../../../../../shared/types/AiConnection'

let overview: AiOverview

function show(desktop: AiAppState = 'not-set-up', overrides: Partial<AiOverview> = {}): void {
  overview = makeAiOverview({
    apps: [
      { client: 'claude-desktop', state: desktop },
      { client: 'claude-code', state: 'absent' }
    ],
    ...overrides
  })
  renderWithProviders(<AiSettings />)
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const queryButton = (name: string): HTMLElement | null => screen.queryByRole('button', { name })
const apps = (): Promise<HTMLElement> =>
  screen.findByRole('list', { name: 'KI-Anwendungen auf diesem Mac' })

beforeEach(() => {
  window.api = createMockApi({ ai: { overview: vi.fn(async () => overview) } })
})

describe('KI-Anwendung einrichten und entfernen', () => {
  it('erklärt die Schritte und kopiert den Satz (AK 1)', async () => {
    const user = userEvent.setup()
    show()
    await apps()
    expect(screen.getByText('Therascript in der KI-Anwendung einrichten')).toBeInTheDocument()
    expect(screen.getByText('KI-Anwendung neu starten')).toBeInTheDocument()
    expect(screen.getByText('Hier die Rechte festlegen')).toBeInTheDocument()
    expect(screen.getByText('Keine Verbindung vorhanden.')).toBeInTheDocument()

    await user.click(button('Satz kopieren'))
    expect(await navigator.clipboard.readText()).toBe(
      'Verbinde dich mit Therascript und zeig mir meine Patientendossiers.'
    )
    expect(button('Kopiert')).toBeInTheDocument()
  })

  it('richtet ein (AK 10)', async () => {
    show()
    await apps()
    await userEvent.click(button('Einrichten: Claude Desktop'))
    expect(window.api.ai.setUp).toHaveBeenCalledWith('claude-desktop')
    expect(await screen.findByText(/in Claude Desktop eingerichtet/)).toBeInTheDocument()
  })

  it('lässt den Fokus in der Zeile, wenn «Einrichten» zu «Entfernen» wird', async () => {
    window.api.ai.setUp = vi.fn(async () => {
      overview = { ...overview, apps: [{ client: 'claude-desktop', state: 'set-up' }] }
      return { ok: true as const }
    })
    show()
    await apps()
    button('Einrichten: Claude Desktop').focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(button('Entfernen: Claude Desktop')).toHaveFocus())
  })

  it.each([
    ['unreadable', /Therascript hat nichts geändert/],
    ['write-failed', /liess sich nicht speichern/],
    ['app-absent', /Claude Desktop wurde auf diesem Mac nicht gefunden/]
  ] as const)('meldet beim Einrichten «%s»', async (reason, text) => {
    window.api.ai.setUp = vi.fn().mockResolvedValue({ ok: false, reason })
    show()
    await apps()
    await userEvent.click(button('Einrichten: Claude Desktop'))
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('sperrt das Einrichten ausserhalb des Programme-Ordners und sagt, was zu tun ist (AK 14)', async () => {
    show('other-copy', { canSetUp: false })
    await apps()
    expect(screen.getByText(/Ordner «Programme»/)).toBeInTheDocument()
    expect(button('Erneut einrichten: Claude Desktop')).toBeDisabled()
    // Entfernen bleibt möglich
    expect(button('Entfernen: Claude Desktop')).toBeEnabled()
  })

  it('bietet bei einer anderen Kopie «Erneut einrichten» an', async () => {
    show('other-copy')
    const list = await apps()
    expect(within(list).getByText(/andere Kopie von Therascript/)).toBeInTheDocument()
    await userEvent.click(button('Erneut einrichten: Claude Desktop'))
    expect(window.api.ai.setUp).toHaveBeenCalledWith('claude-desktop')
  })

  it.each(['absent', 'unreadable'] as const)('bietet im Zustand «%s» keine Aktion', async (s) => {
    show(s)
    await apps()
    expect(queryButton('Einrichten: Claude Desktop')).not.toBeInTheDocument()
    expect(queryButton('Entfernen: Claude Desktop')).not.toBeInTheDocument()
  })

  it('entfernt ohne Verbindung direkt (AK 10)', async () => {
    show('set-up')
    await apps()
    await userEvent.click(button('Entfernen: Claude Desktop'))
    expect(window.api.ai.remove).toHaveBeenCalledWith('claude-desktop', false)
    expect(await screen.findByText('Therascript aus Claude Desktop entfernt.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('entfernt mit Verbindung erst nach Bestätigung und nennt die Folgen (AK 12, PC 8)', async () => {
    window.api.ai.remove = vi.fn(async (_client, confirmed) =>
      confirmed ? { ok: true as const } : { ok: false as const, reason: 'has-connection' as const }
    )
    show('set-up', { connections: [makeAiConnection({ name: 'Praxis' })] })
    await apps()

    await userEvent.click(button('Entfernen: Claude Desktop'))
    const dialog = await screen.findByRole('dialog', {
      name: 'Therascript aus Claude Desktop entfernen?'
    })
    expect(dialog).toHaveTextContent(
      'die Verbindung «Praxis» mit ihren Rechten und ihrem Zugriffsprotokoll'
    )
    expect(dialog).toHaveTextContent('nicht mehr auf Patientendossiers zugreifen')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    expect(window.api.ai.remove).toHaveBeenCalledTimes(1)
    expect(button('Entfernen: Claude Desktop')).toHaveFocus()

    await userEvent.click(button('Entfernen: Claude Desktop'))
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen und löschen' }))
    expect(window.api.ai.remove).toHaveBeenLastCalledWith('claude-desktop', true)
    expect(
      await screen.findByText(
        'Therascript aus Claude Desktop entfernt und Verbindung «Praxis» gelöscht.'
      )
    ).toBeInTheDocument()
  })

  // Der Eintrag kann in der KI-Anwendung selbst entfernt worden sein
  it('lässt eine Verbindung ohne Eintrag entfernen (PC 8)', async () => {
    window.api.ai.remove = vi.fn(async (_client, confirmed) =>
      confirmed ? { ok: true as const } : { ok: false as const, reason: 'has-connection' as const }
    )
    show('not-set-up', { connections: [makeAiConnection({ name: 'Praxis' })] })
    await apps()
    expect(
      screen.getByText('Nicht eingerichtet. Die Verbindung «Praxis» besteht noch.')
    ).toBeInTheDocument()
    expect(button('Einrichten: Claude Desktop')).toBeEnabled()

    await userEvent.click(button('Entfernen: Claude Desktop'))
    await userEvent.click(await screen.findByRole('button', { name: 'Entfernen und löschen' }))
    expect(window.api.ai.remove).toHaveBeenLastCalledWith('claude-desktop', true)
  })

  it('nennt die unlesbare Einstellungsdatei', async () => {
    show('unreadable')
    await apps()
    expect(screen.getByText(/claude_desktop_config\.json/)).toBeInTheDocument()
  })

  it('meldet beim Entfernen mit offener Anfrage keine verschwundene Anfrage', async () => {
    window.api.ai.remove = vi.fn(async () => {
      overview = makeAiOverview()
      emitApiEvent(window.api, 'ai.onChanged')
      return { ok: true as const }
    })
    show('set-up', { requests: [makeAiRequest()] })
    await apps()
    await userEvent.click(button('Entfernen: Claude Desktop'))
    await waitFor(() =>
      expect(screen.getByText('Therascript aus Claude Desktop entfernt.')).toBeInTheDocument()
    )
    expect(screen.queryByText(/ist nicht mehr offen/)).not.toBeInTheDocument()
  })

  it('zeigt Verbindungen mit Name, KI-Anwendung und Anzahl Rechte', async () => {
    show('set-up', {
      connections: [
        makeAiConnection({
          name: 'Praxis',
          rights: [
            { dossierId: 'd1', right: 'read' },
            { dossierId: 'd2', right: 'write' }
          ]
        })
      ]
    })
    const region = await screen.findByRole('region', { name: 'Verbindungen' })
    expect(region).toHaveTextContent('Praxis')
    expect(region).toHaveTextContent('Claude Desktop')
    expect(region).toHaveTextContent('Patientendossiers: 2 lesbar, 1 schreibbar')
    expect(screen.getByText('Eingerichtet, verbunden als «Praxis».')).toBeInTheDocument()
  })
})
