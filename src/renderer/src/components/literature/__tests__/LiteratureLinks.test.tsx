import { describe, it, expect, vi, afterEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SessionCard } from '../../SessionCard'
import { DeleteSessionDialog } from '../../DeleteSessionDialog'
import { BookOpen } from 'lucide-react'
import { PanelTabs } from '../../review/PanelTabs'
import { DossierLiterature } from '../../dossier/DossierLiterature'
import { EntryLiterature } from '../EntryLiterature'
import { WorkLinksPanel } from '../WorkLinksPanel'
import { LinkLiteraturePopover } from '../LinkLiteraturePopover'
import { WorkLinksPopover } from '../WorkLinksPopover'
import { AI_LINK_FOOTNOTE } from '../linkFootnote'
import { summarizeDeletion } from '../../../utils/dossierDeletion'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, makeSession } from '../../../test/mockApi'
import { makeDeletePreview, makeDossierRef } from '../../../test/dossierFixtures'
import { makeDossierWork, makeLinkedEntry, makeWork } from '../../../test/literatureFixtures'
import { _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'

/** #279 — Verknüpfungen zwischen Werken, Patientendossiers und Einträgen. */

const refs = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `w${i + 1}`,
    title: `Werk ${i + 1}`,
    author: '',
    year: null
  }))

/** Klartexttitel, der in der pseudonymisierten Ansicht nirgends stehen darf. */
const HIDDEN = 'Ruth Gerber'
const entry = makeLinkedEntry({
  title: 'Gespräch mit [PERSON 1]',
  titlePlain: `Gespräch mit ${HIDDEN}`
})

function setApi(overrides: Parameters<typeof createMockApi>[0] = {}): void {
  window.api = createMockApi(overrides)
  _resetViewModeStoreForTests()
}

afterEach(() => _resetViewModeStoreForTests())

function expectNoClearName(): void {
  expect(document.body.innerHTML).not.toContain(HIDDEN)
}

describe('Karten', () => {
  it('«+n» klappt an Ort auf, auch bei einem gescheiterten Eintrag (#279 AK 3)', async () => {
    setApi()
    const user = userEvent.setup()
    renderWithProviders(
      <SessionCard
        session={{ ...makeSession({ status: 'error' }), dossiers: [], literature: refs(4) }}
        onDelete={vi.fn()}
      />
    )
    const group = screen.getByRole('group', { name: 'Fachliteratur' })
    expect(within(group).getAllByRole('button', { name: /öffnen$/ })).toHaveLength(2)

    const more = within(group).getByRole('button', { name: '2 weitere Werke' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await user.click(more)

    expect(within(group).getAllByRole('button', { name: /öffnen$/ })).toHaveLength(4)
    expect(within(group).getByRole('button', { name: 'Weniger Werke zeigen' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
  })
})

describe('Tab «Literatur» einer Sitzung', () => {
  it('lists the works and unlinks one', async () => {
    setApi({
      literature: { listForSession: vi.fn().mockResolvedValue([makeWork()]) }
    })
    const user = userEvent.setup()
    renderWithProviders(<EntryLiterature sessionId="s1" sessionLabel="Erstgespräch" />)

    await user.click(
      await screen.findByRole('button', {
        name: 'Verknüpfung mit «Grundlagen der Gesprächsführung» lösen'
      })
    )

    expect(window.api.literature.unlink).toHaveBeenCalledWith('w1', { kind: 'session', id: 's1' })
    expect(screen.getByRole('button', { name: 'Literatur verknüpfen' })).toHaveFocus()
  })
})

describe('Tab «Literatur» eines Patientendossiers', () => {
  it('names the origin; only direct links can be unlinked here (#279 AK 4)', async () => {
    setApi({
      literature: {
        listForDossier: vi
          .fn()
          .mockResolvedValue([
            makeDossierWork({ id: 'w3', title: 'C beide', direct: true, via: [entry] }),
            makeDossierWork({ id: 'w1', title: 'A direkt' }),
            makeDossierWork({ id: 'w2', title: 'B über Eintrag', direct: false, via: [entry] })
          ])
      }
    })
    const user = userEvent.setup()
    renderWithProviders(<DossierLiterature dossierId="d1" dossierName="Hofer, Lukas" />)

    await screen.findByRole('button', { name: 'A direkt' })
    expect(screen.getAllByRole('button', { name: /^(A|B|C) / }).map((b) => b.textContent)).toEqual([
      'A direkt',
      'B über Eintrag',
      'C beide'
    ])
    expect(screen.getAllByText(/^Über/)).toHaveLength(2)
    expect(
      screen.queryByRole('button', { name: 'Verknüpfung mit «B über Eintrag» lösen' })
    ).toBeNull()
    expectNoClearName()

    await user.click(screen.getByRole('button', { name: 'Verknüpfung mit «C beide» lösen' }))
    expect(window.api.literature.unlink).toHaveBeenCalledWith('w3', { kind: 'dossier', id: 'd1' })
    expect(
      await screen.findByText(/Das Werk bleibt über «Gespräch mit \[PERSON 1\]» sichtbar\./)
    ).toBeInTheDocument()
  })
})

describe('Verknüpfungen eines Werks (#279 AK 5)', () => {
  const work = makeWork({
    dossiers: [makeDossierRef()],
    entries: [{ ...entry, status: 'processing' }]
  })

  it('unlinks an entry that cannot be opened yet', async () => {
    setApi()
    const user = userEvent.setup()
    renderWithProviders(<WorkLinksPanel work={work} />)

    expect(screen.queryByRole('button', { name: 'Gespräch mit [PERSON 1]' })).toBeNull()
    await user.click(
      screen.getByRole('button', {
        name: 'Verknüpfung mit «Gespräch mit [PERSON 1]» lösen'
      })
    )
    expect(window.api.literature.unlink).toHaveBeenCalledWith('w1', { kind: 'session', id: 'e1' })
    expectNoClearName()
  })

  it('picker: entries of every status, filter never matches the hidden title', async () => {
    setApi({
      sessions: {
        list: vi.fn().mockResolvedValue([
          {
            ...makeSession({
              id: 's9',
              title: 'Gespräch mit [PERSON 1]',
              status: 'recording'
            }),
            titlePlain: `Gespräch mit ${HIDDEN}`,
            dossiers: [],
            literature: []
          }
        ])
      }
    })
    const user = userEvent.setup()
    renderWithProviders(<WorkLinksPopover work={makeWork()} onClose={vi.fn()} />)

    const box = await screen.findByRole('checkbox', { name: /Gespräch mit \[PERSON 1\]/ })
    expectNoClearName()
    await user.click(box)
    expect(window.api.literature.link).toHaveBeenCalledWith('w1', { kind: 'session', id: 's9' })

    await user.type(screen.getByPlaceholderText('Dossier oder Eintrag suchen'), 'Gerber')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('picker of works: checks direct links only; hint only with a connection', async () => {
    const list = vi
      .fn()
      .mockResolvedValue([
        makeWork({ dossiers: [makeDossierRef()] }),
        makeWork({ id: 'w2', title: 'Anderes Werk', entries: [entry] })
      ])
    setApi({ literature: { list } })
    const first = renderWithProviders(
      <LinkLiteraturePopover
        target={{ kind: 'dossier', id: 'd1' }}
        targetLabel="Hofer, Lukas"
        onClose={vi.fn()}
      />
    )
    expect(
      await screen.findByRole('checkbox', { name: /Grundlagen der Gesprächsführung/ })
    ).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Anderes Werk/ })).not.toBeChecked()
    expect(screen.queryByText(AI_LINK_FOOTNOTE)).toBeNull()
    first.unmount()

    setApi({
      literature: { list },
      ai: {
        overview: vi.fn().mockResolvedValue({
          canSetUp: true,
          apps: [],
          connections: [{ id: 'c1' }],
          requests: []
        })
      }
    })
    renderWithProviders(
      <LinkLiteraturePopover
        target={{ kind: 'session', id: 's1' }}
        targetLabel="Erstgespräch"
        onClose={vi.fn()}
      />
    )
    await waitFor(() => expect(screen.getByText(AI_LINK_FOOTNOTE)).toBeInTheDocument())
  })
})

describe('Löschdialoge (#279 PC 1)', () => {
  it('a session names linked literature only when there is some', async () => {
    setApi()
    const view = renderWithProviders(
      <DeleteSessionDialog
        session={{ ...makeSession(), literature: [] }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expect(screen.queryByText('Verknüpfte Fachliteratur')).toBeNull()
    view.unmount()

    renderWithProviders(
      <DeleteSessionDialog
        session={{ ...makeSession(), literature: refs(1) }}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expect(screen.getByText('Verknüpfte Fachliteratur')).toBeInTheDocument()
  })

  it('a dossier keeps linked literature', () => {
    const kept = (literatureCount: number): string[] =>
      summarizeDeletion(makeDeletePreview({ literatureCount })).sections.flatMap((s) => s.items)

    expect(kept(0)).not.toContain('Verknüpfte Fachliteratur')
    expect(kept(2)).toContain('Verknüpfte Fachliteratur')
  })
})

describe('Auswahl in der Seitenleiste', () => {
  it('verknüpft bei einem Klick auf den Titel und bleibt offen', async () => {
    setApi({
      literature: {
        list: vi.fn().mockResolvedValue([makeWork()]),
        listForSession: vi.fn().mockResolvedValue([])
      }
    })
    const user = userEvent.setup()
    renderWithProviders(
      <PanelTabs
        idPrefix="side"
        tabs={[
          {
            id: 'literature',
            label: 'Literatur',
            icon: BookOpen,
            content: <EntryLiterature sessionId="s1" sessionLabel="Erstgespräch" />
          }
        ]}
      />
    )

    await user.click(await screen.findByRole('button', { name: 'Literatur verknüpfen' }))
    const picker = await screen.findByRole('dialog')
    await user.click(await within(picker).findByText('Grundlagen der Gesprächsführung'))

    expect(window.api.literature.link).toHaveBeenCalledWith('w1', { kind: 'session', id: 's1' })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
