import { act, fireEvent, screen } from '@testing-library/react'
import { WhatsNewDialog } from '../WhatsNewDialog'
import { createMockApi } from '../../../test/mockApi'
import { renderWithProviders } from '../../../test/renderWithProviders'

function setup(autoShow: boolean, version = '0.12.2', ready = true) {
  window.api = createMockApi({
    whatsNew: { state: vi.fn().mockResolvedValue({ version, autoShow }) }
  })
  renderWithProviders(<WhatsNewDialog ready={ready} />)
}

describe('WhatsNewDialog', () => {
  it('shows only the installed version and remembers closing', async () => {
    setup(true)
    expect(await screen.findByRole('dialog', { name: 'Neu in Version 0.12.2' })).toBeTruthy()
    expect(screen.getByText('Sprecher zuordnen')).toBeTruthy()
    expect(screen.queryByText('Neue Spracherkennung')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Schliessen' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(window.api.whatsNew.dismiss).toHaveBeenCalled()
  })

  it('waits for the other startup notices', async () => {
    setup(true, '0.12.2', false)
    await vi.waitFor(() => expect(window.api.whatsNew.state).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('waits while another dialog is open', async () => {
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    other.setAttribute('aria-modal', 'true')
    document.body.appendChild(other)
    setup(true)
    await vi.waitFor(() => expect(window.api.whatsNew.state).toHaveBeenCalled())
    expect(screen.queryByText('Sprecher zuordnen')).toBeNull()
    other.remove()
    expect(await screen.findByText('Sprecher zuordnen')).toBeTruthy()
  })

  it('waits for a dialog opened while the startup questions were pending', async () => {
    let answer: (state: { version: string; autoShow: boolean }) => void = () => {}
    window.api = createMockApi({
      whatsNew: {
        state: vi.fn(
          () => new Promise<{ version: string; autoShow: boolean }>((resolve) => (answer = resolve))
        )
      }
    })
    renderWithProviders(<WhatsNewDialog ready />)
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    other.setAttribute('aria-modal', 'true')
    document.body.appendChild(other)
    await act(async () => answer({ version: '0.12.2', autoShow: true }))
    expect(screen.queryByText('Sprecher zuordnen')).toBeNull()
    other.remove()
    expect(await screen.findByText('Sprecher zuordnen')).toBeTruthy()
  })

  it.each([
    [false, '0.12.2'],
    [true, '9.9.9']
  ])('stays hidden (autoShow %s, version %s)', async (autoShow, version) => {
    setup(autoShow, version)
    await vi.waitFor(() => expect(window.api.whatsNew.state).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
