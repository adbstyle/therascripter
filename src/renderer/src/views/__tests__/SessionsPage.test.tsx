import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionsPage from '../SessionsPage'
import type { SessionListItem } from '../../../../shared/types/Dossier'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { renderWithProviders } from '../../test/renderWithProviders'
import { _resetOverviewsForTests } from '../../stores/overviews'
import { _resetSearchSessionForTests } from '../../stores/searchSession'
import { _resetDossierNamesForTests } from '../../stores/dossierNames'
import { _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'

const render = renderWithProviders

beforeEach(() => {
  _resetOverviewsForTests()
  _resetSearchSessionForTests()
  _resetDossierNamesForTests()
  _resetViewModeStoreForTests()
})

const row = (title: string): HTMLElement => screen.getByRole('article', { name: new RegExp(title) })

async function chooseRowAction(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
  action: string
): Promise<void> {
  await user.click(screen.getByRole('button', { name: `Aktionen für «${title}»` }))
  await user.click(screen.getByRole('menuitem', { name: action }))
}

const titles = (): string[] =>
  screen.queryAllByRole('article').map((el) => el.querySelector('p')!.textContent!)

const daysAgo = (days: number): string => {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(12, 0, 0, 0)
  return date.toISOString()
}

function makeSession(overrides: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: 'test-id',
    title: 'Sitzung 14.02.2026 14:30',
    type: 'audio',
    status: 'review',
    audioPath: null,
    transcriptPath: null,
    anonymizedPath: null,
    diarizationPath: null,
    alignedTranscriptPath: null,
    pdfPath: null,
    extractedPath: null,
    entityMap: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    reviewAt: null,
    wordCount: null,
    anonymizationCount: null,
    summary: null,
    summaryModelId: null,
    summarizedAt: null,
    plannedSteps: null,
    retryCount: 0,
    pdfHasScannedPages: null,
    processedWithModels: null,
    dossiers: [],
    literature: [],
    ...overrides
  }
}

const mockSessions = {
  list: vi.fn(),
  delete: vi.fn(),
  rename: vi.fn()
}

beforeEach(() => {
  vi.clearAllMocks()
  window.api = createMockApi({ sessions: mockSessions })
})

describe('SessionsPage', () => {
  it('shows loading state initially', () => {
    mockSessions.list.mockReturnValue(new Promise(() => {}))
    render(<SessionsPage />)
    expect(screen.getByText('Laden …')).toBeInTheDocument()
  })

  it('shows empty state when no sessions', async () => {
    mockSessions.list.mockResolvedValue([])
    render(<SessionsPage />)

    await waitFor(() => {
      expect(screen.getByText('Noch keine Einträge')).toBeInTheDocument()
    })
  })

  it('shows error state on API failure', async () => {
    mockSessions.list.mockRejectedValue(new Error('DB error'))
    render(<SessionsPage />)

    await waitFor(() => {
      expect(screen.getByText('Einträge konnten nicht geladen werden')).toBeInTheDocument()
    })
    mockSessions.list.mockResolvedValue([])
    await userEvent.click(screen.getByRole('button', { name: 'Erneut laden' }))
    expect(await screen.findByText('Noch keine Einträge')).toBeInTheDocument()
  })

  it('renders sessions grouped by time', async () => {
    const sessions = [
      makeSession({ id: '1', title: 'Heute Session', createdAt: new Date().toISOString() })
    ]
    mockSessions.list.mockResolvedValue(sessions)
    render(<SessionsPage />)

    await waitFor(() => {
      expect(screen.getByText('Heute')).toBeInTheDocument()
      expect(screen.getByText('Heute Session')).toBeInTheDocument()
    })
  })

  it('shows delete confirmation dialog', async () => {
    const user = userEvent.setup()
    const sessions = [makeSession({ id: '1', title: 'My Session' })]
    mockSessions.list.mockResolvedValue(sessions)
    render(<SessionsPage />)

    await waitFor(() => {
      expect(screen.getByText('My Session')).toBeInTheDocument()
    })

    await chooseRowAction(user, 'My Session', 'Löschen')

    expect(screen.getByRole('dialog', { name: 'Eintrag löschen' })).toBeInTheDocument()
  })

  // Issue #202, AK 3: the list names what exists for this session
  it('lists exactly the data of this session in the delete dialog', async () => {
    const user = userEvent.setup()
    const sessions = [
      makeSession({
        id: '1',
        title: 'Meine Sitzung',
        audioPath: null,
        transcriptPath: '/t.json',
        anonymizedPath: '/a.json',
        summary: 'Zusammenfassung'
      })
    ]
    mockSessions.list.mockResolvedValue(sessions)
    render(<SessionsPage />)

    await waitFor(() => {
      expect(screen.getByText('Meine Sitzung')).toBeInTheDocument()
    })
    await chooseRowAction(user, 'Meine Sitzung', 'Löschen')

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('«Meine Sitzung» und alle zugehörigen Daten')
    const items = within(dialog)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(items).toEqual([
      'Transkript inklusive Ihrer Bearbeitungen',
      'Pseudonymisierung samt den Originaltexten aller Platzhalter',
      'Zwischenergebnisse der Verarbeitung',
      'Titel und Zusammenfassung'
    ])
  })

  // Epic #192: die Liste lädt nach jeder Änderung im Main-Prozess selbst nach
  it('lädt nach sessions:changed neu, ohne Refresh-Trigger von aussen', async () => {
    mockSessions.list.mockResolvedValue([])
    render(<SessionsPage />)
    await screen.findByText('Noch keine Einträge')

    mockSessions.list.mockResolvedValue([makeSession({ id: '1', title: 'Neue Sitzung' })])
    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))

    expect(await screen.findByText('Neue Sitzung')).toBeInTheDocument()
  })

  it('bündelt einen Sturm von Änderungen zu höchstens einer nachgeschobenen Abfrage', async () => {
    let resolveFirst: (value: SessionListItem[]) => void = () => {}
    mockSessions.list.mockReturnValueOnce(
      new Promise<SessionListItem[]>((resolve) => {
        resolveFirst = resolve
      })
    )
    mockSessions.list.mockResolvedValue([])
    render(<SessionsPage />)
    await waitFor(() => expect(mockSessions.list).toHaveBeenCalled())
    const callsAfterMount = mockSessions.list.mock.calls.length

    act(() => {
      for (let i = 0; i < 5; i++) emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] })
    })
    await act(async () => resolveFirst([]))

    await screen.findByText('Noch keine Einträge')
    expect(mockSessions.list.mock.calls.length).toBe(callsAfterMount + 1)
  })

  it('importiert per Ziehen und Ablegen nur PDF-Dateien', async () => {
    mockSessions.list.mockResolvedValue([])
    window.api.import.getPathForFile = vi.fn((file: File) => `/tmp/${file.name}`)
    render(<SessionsPage />)
    const empty = await screen.findByText('Noch keine Einträge')

    const files = [
      new File(['%PDF'], 'bericht.pdf', { type: 'application/pdf' }),
      new File(['x'], 'notiz.txt', { type: 'text/plain' })
    ]
    fireEvent.drop(empty, { dataTransfer: { files } })

    await waitFor(() => expect(window.api.import.pdf).toHaveBeenCalledWith(['/tmp/bericht.pdf']))
  })
})

describe('SessionsPage — Patientendossiers (#205)', () => {
  const hofer = {
    id: 'd1',
    firstName: 'Lukas',
    lastName: 'Hofer',
    publicId: 'K7QF-2M9X',
    birthDate: '1978-02-03'
  }

  it('names the dossiers of each entry in its facts (AK 13)', async () => {
    window.api = createMockApi({
      sessions: {
        list: vi.fn().mockResolvedValue([
          { ...makeSession({ id: 'a', title: 'Mit Dossier' }), dossiers: [hofer] },
          { ...makeSession({ id: 'b', title: 'Ohne Dossier' }), dossiers: [] }
        ])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Mit Dossier')
    expect(row('Mit Dossier')).toHaveTextContent('Hofer, Lukas')
    expect(row('Ohne Dossier')).not.toHaveTextContent('Hofer')
  })

  it('offers assignment in the menu in every state, also while processing (AK 15)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: {
        list: vi.fn().mockResolvedValue([
          { ...makeSession({ id: 'p', title: 'Läuft', status: 'processing' }), dossiers: [] },
          { ...makeSession({ id: 'e', title: 'Kaputt', status: 'error' }), dossiers: [] }
        ])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Läuft')
    for (const title of ['Läuft', 'Kaputt']) {
      await user.click(screen.getByRole('button', { name: `Aktionen für «${title}»` }))
      expect(screen.getByRole('menuitem', { name: 'Dossier zuordnen' })).toBeInTheDocument()
      await user.keyboard('{Escape}')
    }
  })

  it('reloads when a dossier changes — the badges show its name (AK 5)', async () => {
    const list = vi.fn().mockResolvedValue([])
    window.api = createMockApi({ sessions: { list } })
    render(<SessionsPage />)
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await act(async () => emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('names the dossiers the session disappears from in the delete dialog (AK 23)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: {
        list: vi.fn().mockResolvedValue([
          {
            ...makeSession({ id: 'a', title: 'Paargespräch' }),
            dossiers: [hofer, { ...hofer, id: 'd2', firstName: 'Maria', publicId: 'B4RT-7HWD' }]
          }
        ])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Paargespräch')
    await chooseRowAction(user, 'Paargespräch', 'Löschen')
    const dialog = screen.getByRole('dialog', { name: 'Eintrag löschen' })
    expect(within(dialog).getByText('Verschwindet aus den Patientendossiers:')).toBeInTheDocument()
    expect(within(dialog).getByText('Hofer, Lukas (03.02.1978 · K7QF-2M9X)')).toBeInTheDocument()
    expect(within(dialog).getByText('Hofer, Maria (03.02.1978 · B4RT-7HWD)')).toBeInTheDocument()
  })

  it('uses the singular for exactly one dossier', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: {
        list: vi
          .fn()
          .mockResolvedValue([{ ...makeSession({ id: 'a', title: 'Einzeln' }), dossiers: [hofer] }])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Einzeln')
    await chooseRowAction(user, 'Einzeln', 'Löschen')
    expect(screen.getByText('Verschwindet aus dem Patientendossier:')).toBeInTheDocument()
    expect(screen.queryByText('Verschwindet aus den Patientendossiers:')).not.toBeInTheDocument()
  })

  it('omits the section for a session without dossier (AK 23)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: {
        list: vi
          .fn()
          .mockResolvedValue([{ ...makeSession({ id: 'a', title: 'Allein' }), dossiers: [] }])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Allein')
    await chooseRowAction(user, 'Allein', 'Löschen')
    expect(screen.queryByText('Verschwindet aus den Patientendossiers:')).not.toBeInTheDocument()
  })

  it('shows the document date of a PDF without changing the order (AK 13/15)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: {
        list: vi.fn().mockResolvedValue([
          {
            ...makeSession({ id: 'new', title: 'Neu importiert', type: 'pdf' }),
            documentDate: '2020-01-01',
            dossiers: []
          },
          { ...makeSession({ id: 'old', title: 'Älter', createdAt: daysAgo(2) }), dossiers: [] }
        ])
      }
    })
    render(<SessionsPage />)
    await screen.findByText('Neu importiert')
    expect(row('Neu importiert')).toHaveTextContent('Dokumentdatum 01.01.2020')
    expect(titles()).toEqual(['Neu importiert', 'Älter'])
    expect(screen.getByRole('heading', { name: 'Heute' })).toBeInTheDocument()

    await chooseRowAction(user, 'Neu importiert', 'Dokumentdatum ändern')
    expect(screen.getByRole('dialog', { name: 'Dokumentdatum festlegen' })).toBeInTheDocument()
  })
})
