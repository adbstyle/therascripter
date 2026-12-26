import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useAiRequestNavigation } from '../../../hooks/useAiRequestNavigation'
import { useNavigation } from '../../../navigation/navigation'
import { routeKey } from '../../../navigation/routes'
import Settings from '../../../views/Settings'
import AppShell from '../../shell/AppShell'
import { DialogShell } from '../../DialogShell'
import { renderWithProviders } from '../../../test/renderWithProviders'
import {
  createMockApi,
  emitApiEvent,
  makeAiConnection,
  makeAiOverview,
  makeAiRequest
} from '../../../test/mockApi'
import type { AiOverview } from '../../../../../shared/types/AiConnection'

let overview: AiOverview

const changed = async (next: AiOverview): Promise<void> => {
  overview = next
  await act(async () => emitApiEvent(window.api, 'ai.onChanged'))
}

beforeEach(() => {
  overview = makeAiOverview()
  window.api = createMockApi({ ai: { overview: vi.fn(async () => overview) } })
})

function Probe(): React.JSX.Element {
  useAiRequestNavigation()
  const { route, navigate } = useNavigation()
  const [dialog, setDialog] = useState(false)
  return (
    <div>
      <p data-testid="route">{routeKey(route)}</p>
      <button onClick={() => navigate({ kind: 'sessions' })}>Weg</button>
      <button onClick={() => setDialog(true)}>Dialog öffnen</button>
      {dialog && (
        <DialogShell ariaLabel="Dialog" onDismiss={() => setDialog(false)}>
          <button onClick={() => setDialog(false)}>Schliessen</button>
        </DialogShell>
      )}
    </div>
  )
}

const route = (): HTMLElement => screen.getByTestId('route')

describe('useAiRequestNavigation', () => {
  it('führt bei einer beim Start offenen Anfrage zu den KI-Verbindungen (PC 5)', async () => {
    overview = makeAiOverview({ requests: [makeAiRequest()] })
    renderWithProviders(<Probe />)
    await waitFor(() => expect(route()).toHaveTextContent('settings:ki'))
  })

  it('führt bei jeder neuen Anfrage nur einmal hin', async () => {
    renderWithProviders(<Probe />)
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(route()).toHaveTextContent('settings:ki')

    await userEvent.click(screen.getByRole('button', { name: 'Weg' }))
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(route()).toHaveTextContent('sessions')

    await changed(
      makeAiOverview({
        requests: [makeAiRequest(), makeAiRequest({ id: 'r2', client: 'claude-code' })]
      })
    )
    expect(route()).toHaveTextContent('settings:ki')
  })

  it('führt wieder hin, wenn die KI-Anwendung erneut fragt (PC 5)', async () => {
    renderWithProviders(<Probe />)
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    await userEvent.click(screen.getByRole('button', { name: 'Weg' }))

    await changed(
      makeAiOverview({
        requests: [makeAiRequest({ requestedAt: '2026-11-20T10:05:00.000Z' })]
      })
    )
    expect(route()).toHaveTextContent('settings:ki')
  })

  it('wartet, bis ein offener Dialog geschlossen ist', async () => {
    renderWithProviders(<Probe />)
    await userEvent.click(screen.getByRole('button', { name: 'Dialog öffnen' }))
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(route()).toHaveTextContent('sessions')

    await userEvent.click(screen.getByRole('button', { name: 'Schliessen' }))
    await waitFor(() => expect(route()).toHaveTextContent('settings:ki'))
  })

  it('zeigt die Anfrage in der App', async () => {
    overview = makeAiOverview({ requests: [makeAiRequest()] })
    renderWithProviders(<AppShell />)
    expect(
      await screen.findByRole('heading', {
        name: 'Claude Desktop möchte sich mit Therascript verbinden'
      })
    ).toBeInTheDocument()
  })
})

describe('Einstellungen: Karte «KI-Verbindungen»', () => {
  const card = (): HTMLElement => screen.getByRole('button', { name: /^KI-Verbindungen/ })

  it.each([
    [makeAiOverview(), 'Keine Verbindung'],
    [makeAiOverview({ connections: [makeAiConnection()] }), '1 Verbindung'],
    [
      makeAiOverview({
        connections: [makeAiConnection(), makeAiConnection({ id: 'c2', client: 'claude-code' })]
      }),
      '2 Verbindungen'
    ],
    [makeAiOverview({ requests: [makeAiRequest()] }), 'Anfrage von Claude Desktop offen']
  ])('fasst den Stand zusammen: %#', async (state, text) => {
    overview = state
    renderWithProviders(<Settings subpage={null} onSubpageChange={vi.fn()} />)
    await waitFor(() => expect(card()).toHaveTextContent(text))
  })

  it('steht zwischen Modelle und Updates und öffnet die Unterseite', async () => {
    const onSubpageChange = vi.fn()
    renderWithProviders(<Settings subpage={null} onSubpageChange={onSubpageChange} />)
    const titles = screen
      .getAllByRole('button')
      .map((b) => b.textContent ?? '')
      .filter((t) => /^(Modelle|KI-Verbindungen|Updates)/.test(t))
    expect(titles.map((t) => t.match(/^(Modelle|KI-Verbindungen|Updates)/)![0])).toEqual([
      'Modelle',
      'KI-Verbindungen',
      'Updates'
    ])
    await userEvent.click(card())
    expect(onSubpageChange).toHaveBeenCalledWith('ki')
  })
})
