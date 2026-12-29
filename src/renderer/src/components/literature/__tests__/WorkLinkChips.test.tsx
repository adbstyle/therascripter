import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkLinkChips } from '../WorkLinkChips'
import { useNavigation } from '../../../navigation/navigation'
import { createMockApi } from '../../../test/mockApi'
import { makeLinkedEntry, makeWork } from '../../../test/literatureFixtures'
import { makeDossierRef } from '../../../test/dossierFixtures'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'

function Route(): React.JSX.Element {
  return <output data-testid="route">{JSON.stringify(useNavigation().route)}</output>
}

beforeEach(() => _resetViewModeStoreForTests())

it('zeigt höchstens drei Verknüpfungen, Dossiers zuerst, ohne Klarnamen', async () => {
  window.api = createMockApi()
  const onMore = vi.fn()
  const work = makeWork({
    dossiers: [makeDossierRef({ id: 'd1' }), makeDossierRef({ id: 'd2' })],
    entries: [
      makeLinkedEntry({ id: 'e1', title: '[PERSON 1] Start', titlePlain: 'Klarname Start' }),
      makeLinkedEntry({ id: 'e2' })
    ]
  })
  renderWithProviders(
    <>
      <WorkLinkChips work={work} onMore={onMore} />
      <Route />
    </>
  )

  const links = screen.getByRole('group', { name: 'Verknüpfungen' })
  expect(within(links).getAllByRole('button')).toHaveLength(4)
  expect(document.body.innerHTML).not.toContain('Klarname')

  await userEvent.click(within(links).getByRole('button', { name: '1 weitere Verknüpfung' }))
  expect(onMore).toHaveBeenCalled()
})
