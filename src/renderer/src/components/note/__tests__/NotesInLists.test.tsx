import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionsPage from '../../../views/SessionsPage'
import { _resetOverviewsForTests } from '../../../stores/overviews'
import { DossierTimeline } from '../../dossier/DossierTimeline'
import RecentList from '../../shell/RecentList'
import Sidebar from '../../shell/Sidebar'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, makeSession } from '../../../test/mockApi'
import { makeDossierRef, makeTimelineEntry } from '../../../test/dossierFixtures'
import { makeNote, makeNoteListItem } from '../../../test/noteFixtures'
import { _resetViewModeStoreForTests, setViewMode } from '../../../viewMode/viewModeStore'

beforeEach(() => {
  _resetViewModeStoreForTests()
  _resetOverviewsForTests()
})

describe('Notizen in Listen (#265)', () => {
  it('zeigt Notizen in «Einträge», auch ohne Sitzungen, und ordnet sie zu (AK 2/4)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      notes: { list: vi.fn().mockResolvedValue([makeNoteListItem()]) },
      dossiers: {
        list: vi.fn().mockResolvedValue([{ ...makeDossierRef(), entryCount: 0 }])
      }
    })
    renderWithProviders(<SessionsPage />)
    expect(await screen.findByText('Verlauf Januar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Aktionen für «Verlauf Januar»' }))
    await user.click(screen.getByRole('menuitem', { name: 'Dossier zuordnen' }))
    await user.click(await screen.findByRole('checkbox'))
    expect(window.api.notes.assign).toHaveBeenCalledWith('n1', makeDossierRef().id)
    expect(window.api.dossiers.assign).not.toHaveBeenCalled()
  })

  it('zeigt Symbol, Wörter und Pseudonymisierungen in der Zeile der Liste', async () => {
    window.api = createMockApi({
      notes: {
        list: vi
          .fn()
          .mockResolvedValue([
            makeNoteListItem({ wordCount: 12, anonymizationCount: 1 }),
            makeNoteListItem({ id: 'n2', heading: 'Ohne', headingPseudo: 'Ohne', wordCount: 3 })
          ])
      }
    })
    renderWithProviders(<SessionsPage />)
    await screen.findByText('Ohne')
    const [first, second] = screen.getAllByRole('article')
    expect(first).toHaveTextContent('12 Wörter · 1 Pseudonymisierung')
    expect(second).toHaveTextContent('3 Wörter')
    expect(screen.getAllByRole('img', { name: 'Notiz' })[0]).toHaveClass('lucide-notebook-pen')
  })

  it('lässt Sitzungen stehen, wenn die Notizen nicht laden', async () => {
    window.api = createMockApi({
      sessions: { list: vi.fn().mockResolvedValue([makeSession({ title: 'Erstgespräch' })]) },
      notes: { list: vi.fn().mockRejectedValue(new Error('weg')) }
    })
    renderWithProviders(<SessionsPage />)
    expect(await screen.findByText('Erstgespräch')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Die Notizen konnten nicht geladen werden.')
  })

  it('sortiert im Verlauf am selben Tag Sitzung, Notiz, PDF', async () => {
    window.api = createMockApi({
      dossiers: {
        timeline: vi.fn().mockResolvedValue([
          makeTimelineEntry({ id: 's', title: 'Sitzung A', sortDay: '2026-11-05' }),
          makeTimelineEntry({
            id: 'p',
            type: 'pdf',
            title: 'Bericht',
            sortDay: '2026-11-05'
          })
        ])
      },
      notes: { list: vi.fn().mockResolvedValue([makeNoteListItem()]) }
    })
    renderWithProviders(<DossierTimeline dossierId="d1" />)
    await screen.findByText('Verlauf Januar')
    expect(screen.getByText(/Wörter/, { selector: 'article[aria-label^="Notiz"] *' })).toBeVisible()
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual([
      'Sitzung: Sitzung A',
      'Notiz: Verlauf Januar',
      'PDF-Dokument: Bericht'
    ])
    expect(window.api.notes.list).toHaveBeenCalledWith('d1')
  })

  it('nennt in «Zuletzt geöffnet» pseudonymisiert nur das Datum (PC 6)', async () => {
    window.api = createMockApi({
      recent: {
        list: vi.fn().mockResolvedValue([{ kind: 'note', note: makeNoteListItem() }])
      }
    })
    renderWithProviders(<RecentList />)
    const entry = await screen.findByRole('button', { name: /Notiz vom 05\.11\.2026/ })
    expect(entry).not.toHaveAttribute('title', expect.stringContaining('Verlauf'))
  })

  it('legt über die Seitenleiste eine Notiz an (AK 1)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({ notes: { create: vi.fn().mockResolvedValue(makeNote()) } })
    renderWithProviders(<Sidebar />)
    await user.click(screen.getByRole('button', { name: 'Neue Notiz' }))
    expect(window.api.notes.create).toHaveBeenCalledWith({})
  })

  it('zeigt Listen und «Zuletzt geöffnet» in der gewählten Ansicht (PC 1)', async () => {
    const note = makeNoteListItem({
      heading: 'Anna kommt',
      headingPseudo: '[PERSON 1] kommt',
      excerpt: '',
      excerptPseudo: '',
      unchecked: false
    })
    window.api = createMockApi({
      notes: { list: vi.fn().mockResolvedValue([note]) },
      recent: { list: vi.fn().mockResolvedValue([{ kind: 'note', note }]) }
    })
    renderWithProviders(
      <>
        <SessionsPage />
        <RecentList />
      </>
    )
    expect(await screen.findAllByText('[PERSON 1] kommt')).toHaveLength(2)
    expect(screen.queryByText('Anna kommt')).toBeNull()
    act(() => setViewMode('plain'))
    expect(screen.getAllByText('Anna kommt')).toHaveLength(2)
  })
})
