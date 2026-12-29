import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionsPage from '../SessionsPage'
import RecentList from '../../components/shell/RecentList'
import { SearchHost } from '../../components/search/SearchHost'
import { createMockApi, emitApiEvent, makeSession } from '../../test/mockApi'
import { renderWithProviders } from '../../test/renderWithProviders'
import {
  _resetOverviewsForTests,
  entriesViewStore,
  requestReveal,
  revealStore,
  updateView
} from '../../stores/overviews'
import { useSyncExternalStore } from 'react'
import { createValueStore } from '../../utils/valueStore'

const recording = createValueStore({ isRecording: false, sessionId: null as string | null })
const level = createValueStore(0)
const duration = createValueStore(0)
vi.mock('../../hooks/useRecording', () => ({
  useRecording: () => ({
    ...useSyncExternalStore(recording.subscribe, recording.get),
    level,
    duration,
    error: null,
    startRecording: vi.fn(),
    stopRecording: vi.fn()
  })
}))

beforeEach(() => {
  _resetOverviewsForTests()
  recording.set({ isRecording: false, sessionId: null })
})

const titles = (): string[] =>
  screen.queryAllByRole('article').map((el) => el.querySelector('p')!.textContent!)

it('zeigt einen unfertigen Eintrag aus «Zuletzt geöffnet» trotz Filter (PC 3)', async () => {
  const user = userEvent.setup()
  const failed = makeSession({ id: 'f', title: 'Kaputt', status: 'error' })
  window.api = createMockApi({
    sessions: { list: vi.fn().mockResolvedValue([makeSession({ title: 'Fertig' }), failed]) },
    recent: { list: vi.fn().mockResolvedValue([{ kind: 'session', session: failed }]) }
  })
  updateView(entriesViewStore, { stands: ['done'] })
  renderWithProviders(
    <>
      <SessionsPage />
      <RecentList />
    </>
  )
  await screen.findByText('Fertig', { selector: 'article p span, article p button' })
  expect(titles()).toEqual(['Fertig'])

  await user.click(await screen.findByRole('button', { name: /Kaputt/ }))
  await waitFor(() => expect(titles()).toContain('Kaputt'))
  expect(entriesViewStore.get().stands).toEqual([])
  expect(revealStore.get().entries).toBeNull()
})

it('zeigt die beendete Aufnahme trotz Eingrenzung (PC 3)', async () => {
  const list = vi.fn().mockResolvedValue([makeSession({ id: 'r', status: 'recording' })])
  window.api = createMockApi({ sessions: { list } })
  updateView(entriesViewStore, { kind: 'note', sort: 'title' })
  recording.set({ isRecording: true, sessionId: 'r' })
  renderWithProviders(<SessionsPage />)
  await screen.findByRole('button', { name: 'Aufnahme stoppen' })

  list.mockResolvedValue([makeSession({ id: 'r', title: 'Eben', status: 'queued' })])
  act(() => recording.set({ isRecording: false, sessionId: null }))
  act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))

  await waitFor(() => expect(titles()).toEqual(['Eben']))
  expect(entriesViewStore.get()).toMatchObject({ kind: 'all', sort: 'title' })
})

it('vergisst vorgemerkte Einträge, die inzwischen gelöscht sind', () => {
  window.api = createMockApi()
  renderWithProviders(<SearchHost />)
  requestReveal('entries', ['a', 'b'])
  act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: ['a'] }))
  expect(revealStore.get().entries).toEqual(['b'])
  act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: ['b'] }))
  expect(revealStore.get().entries).toBeNull()
})
