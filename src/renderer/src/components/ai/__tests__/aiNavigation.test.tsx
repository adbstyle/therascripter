import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useAiRequestNavigation } from '../../../hooks/useAiRequestNavigation'
import { useSettingsWindow } from '../../../hooks/useSettingsWindow'
import {
  _resetSettingsWindowForTests,
  closeSettings,
  openSettings
} from '../../../stores/settingsWindow'
import AppShell from '../../shell/AppShell'
import { DialogShell } from '../../DialogShell'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent, makeAiOverview, makeAiRequest } from '../../../test/mockApi'
import type { AiOverview } from '../../../../../shared/types/AiConnection'

let overview: AiOverview

const changed = async (next: AiOverview): Promise<void> => {
  overview = next
  await act(async () => emitApiEvent(window.api, 'ai.onChanged'))
}

beforeEach(() => {
  _resetSettingsWindowForTests()
  overview = makeAiOverview()
  window.api = createMockApi({ ai: { overview: vi.fn(async () => overview) } })
})

function Probe(): React.JSX.Element {
  useAiRequestNavigation()
  const { open, section } = useSettingsWindow()
  const [dialog, setDialog] = useState(false)
  return (
    <div>
      <p data-testid="window">{open ? `offen:${section}` : 'zu'}</p>
      <button onClick={() => closeSettings()}>Weg</button>
      <button onClick={() => setDialog(true)}>Dialog öffnen</button>
      {dialog && (
        <DialogShell ariaLabel="Dialog" onDismiss={() => setDialog(false)}>
          <button onClick={() => setDialog(false)}>Schliessen</button>
        </DialogShell>
      )}
    </div>
  )
}

const state = (): HTMLElement => screen.getByTestId('window')

describe('useAiRequestNavigation', () => {
  it('führt bei einer beim Start offenen Anfrage zu den KI-Verbindungen (PC 5)', async () => {
    overview = makeAiOverview({ requests: [makeAiRequest()] })
    renderWithProviders(<Probe />)
    await waitFor(() => expect(state()).toHaveTextContent('offen:ki'))
  })

  it('führt bei jeder neuen Anfrage nur einmal hin', async () => {
    renderWithProviders(<Probe />)
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(state()).toHaveTextContent('offen:ki')

    await userEvent.click(screen.getByRole('button', { name: 'Weg' }))
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(state()).toHaveTextContent('zu')

    await changed(
      makeAiOverview({
        requests: [makeAiRequest(), makeAiRequest({ id: 'r2', client: 'claude-code' })]
      })
    )
    expect(state()).toHaveTextContent('offen:ki')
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
    expect(state()).toHaveTextContent('offen:ki')
  })

  it('wartet, bis ein offener Dialog geschlossen ist', async () => {
    renderWithProviders(<Probe />)
    await userEvent.click(screen.getByRole('button', { name: 'Dialog öffnen' }))
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(state()).toHaveTextContent('zu')

    await userEvent.click(screen.getByRole('button', { name: 'Schliessen' }))
    await waitFor(() => expect(state()).toHaveTextContent('offen:ki'))
  })

  it('wechselt im offenen Einstellungsfenster den Bereich', async () => {
    renderWithProviders(<Probe />)
    act(() => openSettings('darstellung'))
    await changed(makeAiOverview({ requests: [makeAiRequest()] }))
    expect(state()).toHaveTextContent('offen:ki')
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
