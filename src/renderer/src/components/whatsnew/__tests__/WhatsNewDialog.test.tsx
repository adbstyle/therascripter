import { fireEvent, screen } from '@testing-library/react'
import { WhatsNewDialog } from '../WhatsNewDialog'
import { createMockApi } from '../../../test/mockApi'
import { renderWithProviders } from '../../../test/renderWithProviders'

function setup(autoShow: boolean, version = '0.12.2') {
  window.api = createMockApi({
    whatsNew: { state: vi.fn().mockResolvedValue({ version, autoShow }) }
  })
  renderWithProviders(<WhatsNewDialog />)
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

  it.each([
    [false, '0.12.2'],
    [true, '9.9.9']
  ])('stays hidden (autoShow %s, version %s)', async (autoShow, version) => {
    setup(autoShow, version)
    await vi.waitFor(() => expect(window.api.whatsNew.state).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
