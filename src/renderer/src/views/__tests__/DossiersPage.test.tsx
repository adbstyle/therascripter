import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Profiler } from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DossiersPage from '../DossiersPage'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { makeDeletePreview, makeDossierListItem } from '../../test/dossierFixtures'
import { useNavigation } from '../../navigation/navigation'
import {
  _resetOverviewsForTests,
  dossiersViewStore,
  requestReveal,
  revealStore,
  updateView
} from '../../stores/overviews'
import { _resetSearchSessionForTests, searchModalOpen } from '../../stores/searchSession'
import { localTodayIso } from '../../../../shared/utils/calendar-date'

const LIST = [
  makeDossierListItem({
    id: 'd1',
    firstName: 'Lea',
    lastName: 'Bachmann',
    publicId: 'D9MQ-4TXY',
    birthDate: '1991-03-14',
    entryCount: 12,
    lastEntryDay: localTodayIso()
  }),
  makeDossierListItem({
    id: 'd2',
    firstName: 'Anna',
    lastName: 'Meier',
    publicId: 'B4RT-7HWD',
    birthDate: '1969-06-11',
    entryCount: 1,
    lastEntryDay: '2025-10-28'
  }),
  makeDossierListItem({
    id: 'd3',
    firstName: 'Anna',
    lastName: 'Meier',
    publicId: 'C3NV-8KPS',
    birthDate: null,
    entryCount: 0,
    lastEntryDay: null
  }),
  makeDossierListItem({
    id: 'd4',
    firstName: 'Jürg',
    lastName: 'Müller',
    publicId: 'G7BC-3DFH',
    createdAt: '2020-01-01T10:00:00.000Z'
  })
]

function renderPage(list = LIST) {
  window.api = createMockApi({ dossiers: { list: vi.fn().mockResolvedValue(list) } })
  return renderWithProviders(<DossiersPage />, { route: { kind: 'dossiers' } })
}

const rows = (): HTMLElement[] => screen.queryAllByRole('article')
const rowNames = (): string[] => rows().map((row) => row.querySelector('p')!.textContent!)
const field = (): HTMLElement => screen.getByRole('textbox', { name: 'Name oder ID filtern' })
const openButton = (name: string): HTMLElement =>
  screen.getAllByRole('button', { name: `${name} öffnen` })[0]

// Die Überschrift steht sofort, die Liste erst nach dem asynchronen Laden —
// vorher fänden synchrone Abfragen nur den Ladezustand
const rowsLoaded = (): Promise<HTMLElement[]> => screen.findAllByRole('article')

async function sortBy(user: ReturnType<typeof userEvent.setup>, option: string): Promise<void> {
  if (screen.queryAllByRole('menu').length === 0) {
    await user.click(screen.getByRole('button', { name: 'Sortieren' }))
  }
  await user.click(screen.getByRole('menuitem', { name: /Sortieren/ }))
  await user.click(screen.getByRole('menuitemradio', { name: option }))
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  _resetOverviewsForTests()
  _resetSearchSessionForTests()
})

describe('DossiersPage', () => {
  it('nennt je Dossier Name, Geburtsdatum, ID, Anzahl und jüngsten Eintrag (AK 4/7)', async () => {
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Patientendossiers' })).toBeInTheDocument()
    await rowsLoaded()
    expect(screen.getByTestId('page-bar')).toHaveTextContent('4')
    const [first] = rows()
    expect(first).toHaveTextContent('Bachmann, Lea')
    expect(first).toHaveTextContent('14.03.1991 · D9MQ-4TXY · 12 Einträge')
    expect(first).toHaveTextContent('Heute')
    const meier = screen.getAllByRole('article', { name: /Meier, Anna/ })
    expect(meier.some((row) => row.textContent!.includes('28.10.2025'))).toBe(true)
    expect(meier.some((row) => row.textContent!.includes('Keine Einträge'))).toBe(true)
    // Keine Gesundheitsdaten in der Übersicht
    expect(screen.queryByText(/Diagnose|F32/)).not.toBeInTheDocument()
  })

  it('erklärt in der leeren Übersicht, wie man ein Dossier anlegt', async () => {
    const user = userEvent.setup()
    renderPage([])
    expect(
      await screen.findByRole('heading', { name: 'Noch keine Patientendossiers' })
    ).toBeInTheDocument()
    expect(screen.getByText(/Legen Sie es mit Vor- und Nachnamen an/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: 'Neues Patientendossier' })
    expect(buttons).toHaveLength(2)
    await user.click(buttons[1])
    expect(
      await screen.findByRole('dialog', { name: 'Neues Patientendossier' })
    ).toBeInTheDocument()
  })

  it('findet über Teile von Namen und ID, mit und ohne Bindestrich (AK 1)', async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsLoaded()
    for (const [query, names] of [
      ['mei ann', ['Meier, Anna', 'Meier, Anna']],
      ['MUELL', ['Müller, Jürg']],
      ['d9mq-4t', ['Bachmann, Lea']],
      ['D9MQ4TXY', ['Bachmann, Lea']]
    ] as const) {
      await user.clear(field())
      await user.type(field(), query)
      await waitFor(() => expect(rowNames()).toEqual(names))
    }
  })

  it('findet nicht nach Geburtsdatum, sagt das und hebt die Eingrenzung auf (PC 4)', async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsLoaded()
    await user.type(field(), '14.03.1991')
    expect(
      await screen.findByText('Kein Patientendossier passt zu «14.03.1991».')
    ).toBeInTheDocument()
    expect(screen.getByText('0 von 4 Patientendossiers')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Suche und Filter zurücksetzen' }))
    expect(rows()).toHaveLength(4)
    expect(field()).toHaveValue('')
  })

  it('grenzt auf Dossiers ohne Einträge ein (AK 2/4)', async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsLoaded()
    const without = LIST.filter((d) => d.entryCount === 0).length
    await user.click(screen.getByRole('button', { name: 'Ohne Einträge' }))
    expect(rows()).toHaveLength(without)
    expect(screen.getByText(`${without} von 4 Patientendossiers`)).toBeInTheDocument()
  })

  it('sortiert nach jüngstem Eintrag, Nachnamen und Anzahl (AK 3, PC 2/3)', async () => {
    const user = userEvent.setup()
    const day = (iso: string): string => `${iso}T12:00:00.000Z`
    renderPage([
      makeDossierListItem({
        id: 'a',
        lastName: 'Zuber',
        entryCount: 1,
        lastEntryDay: '2026-03-01'
      }),
      makeDossierListItem({
        id: 'b',
        lastName: 'Aebi',
        entryCount: 0,
        createdAt: day('2026-02-01')
      }),
      makeDossierListItem({ id: 'c', lastName: 'Meier', entryCount: 7, lastEntryDay: '2026-01-01' })
    ])
    await rowsLoaded()
    const last = (): string[] => rowNames().map((name) => name.split(',')[0])
    expect(last()).toEqual(['Zuber', 'Aebi', 'Meier'])
    await sortBy(user, 'Nachname A–Z')
    expect(last()).toEqual(['Aebi', 'Meier', 'Zuber'])
    await sortBy(user, 'Meiste Einträge')
    expect(last()).toEqual(['Meier', 'Zuber', 'Aebi'])
    expect(screen.queryByText(/Filter$/)).not.toBeInTheDocument()
  })

  it('sucht den Begriff in allen Texten weiter (AK 5)', async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsLoaded()
    await user.type(field(), 'schlaf')
    await user.click(await screen.findByRole('button', { name: '«schlaf» in allen Texten suchen' }))
    expect(searchModalOpen.get()).toBe(true)
  })

  it('öffnet ein Dossier und behält die Eingrenzung bei ‹ (AK 8, PC 1)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({ dossiers: { list: vi.fn().mockResolvedValue(LIST) } })
    function Pages(): React.JSX.Element {
      const { route, back } = useNavigation()
      return route.kind === 'dossiers' ? (
        <DossiersPage />
      ) : (
        <button type="button" onClick={() => back()}>
          zurück
        </button>
      )
    }
    renderWithProviders(<Pages />, { route: { kind: 'dossiers' } })
    await rowsLoaded()
    await user.type(field(), 'bach')
    await user.click(openButton('Bachmann, Lea'))
    await user.click(screen.getByRole('button', { name: 'zurück' }))
    await rowsLoaded()
    expect(field()).toHaveValue('bach')
    expect(rowNames()).toEqual(['Bachmann, Lea'])
  })

  it('bewegt den Fokus mit den Pfeiltasten durch Suchfeld und Zeilen', async () => {
    const user = userEvent.setup()
    renderPage()
    await rowsLoaded()
    await sortBy(user, 'Nachname A–Z')
    await user.keyboard('{Escape}{Escape}')
    field().focus()
    await user.keyboard('{ArrowDown}')
    expect(openButton('Bachmann, Lea')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(openButton('Meier, Anna')).toHaveFocus()
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(field()).toHaveFocus()
  })

  it('löscht über das Menü erst nach Bestätigung (AK 8)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      dossiers: {
        list: vi.fn().mockResolvedValue(LIST),
        deletePreview: vi.fn().mockResolvedValue(makeDeletePreview({ dossierId: 'd1' })),
        delete: vi.fn().mockResolvedValue({ ok: true })
      }
    })
    renderWithProviders(<DossiersPage />, { route: { kind: 'dossiers' } })
    await rowsLoaded()
    await user.click(screen.getByRole('button', { name: 'Aktionen für «Bachmann, Lea»' }))
    await user.click(screen.getByRole('menuitem', { name: 'Löschen' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = await waitFor(() => {
      const buttons = within(dialog).getAllByRole('button')
      expect(buttons).toHaveLength(2)
      return buttons[1]
    })
    expect(window.api.dossiers.delete).not.toHaveBeenCalled()
    await user.click(confirm)
    expect(window.api.dossiers.delete).toHaveBeenCalledWith('d1', 'fp-1')
    expect(await screen.findByText('Patientendossier gelöscht')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('hebt die Eingrenzung auf, wenn sie ein neues Dossier verbirgt', async () => {
    updateView(dossiersViewStore, { query: 'bach', tab: 'empty', sort: 'name' })
    requestReveal('dossiers', 'd4')
    renderPage()
    await waitFor(() => expect(rows()).toHaveLength(4))
    expect(dossiersViewStore.get()).toEqual({ query: '', tab: 'all', sort: 'name' })
    expect(revealStore.get().dossiers).toBeNull()
  })

  it('merkt ein neu angelegtes Dossier zum Anzeigen vor', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      dossiers: {
        create: vi.fn().mockResolvedValue({ ok: true, dossier: { id: 'neu' } })
      }
    })
    renderWithProviders(<DossiersPage />, { route: { kind: 'dossiers' } })
    await screen.findByRole('heading', { name: 'Noch keine Patientendossiers' })
    await user.click(screen.getAllByRole('button', { name: 'Neues Patientendossier' })[0])
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText(/Vorname/), 'Ida')
    await user.type(within(dialog).getByLabelText(/Nachname/), 'Neu')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(revealStore.get().dossiers).toEqual(['neu']))
  })

  it('lädt bei dossiers:changed nach', async () => {
    renderPage()
    await rowsLoaded()
    vi.mocked(window.api.dossiers.list).mockResolvedValue([LIST[0]])
    act(() => emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(rowNames()).toEqual(['Bachmann, Lea']))
  })

  it('bietet nach einem Ladefehler «Erneut laden»', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      dossiers: { list: vi.fn().mockRejectedValueOnce(new Error('weg')).mockResolvedValue(LIST) }
    })
    renderWithProviders(<DossiersPage />, { route: { kind: 'dossiers' } })
    await user.click(await screen.findByRole('button', { name: 'Erneut laden' }))
    expect(await screen.findAllByRole('article')).toHaveLength(4)
  })

  // Lastunabhängig (Abschluss-Check #192): unter CPU-Last streckt jsdom jede
  // absolute Zeit. Geprüft wird deshalb strukturell — Anzeige von 500 Zeilen
  // höchstens linear gegenüber 50 Zeilen (gemessen unmittelbar davor), Filtern
  // nicht teurer als die volle Anzeige, wenige Durchläufe pro Tastendruck —
  // und absolut nur gegen grobe Rückschritte. Die eigentliche Spürbarkeit
  // (PC 5) ist nur in der laufenden App beurteilbar.
  it('zeigt und filtert 500 Dossiers ohne spürbare Verzögerung (AK 15)', async () => {
    const makeMany = (count: number): ReturnType<typeof makeDossierListItem>[] =>
      Array.from({ length: count }, (_, i) =>
        makeDossierListItem({
          id: `d${i}`,
          firstName: `Vorname${i}`,
          lastName: `Nachname${String(i).padStart(3, '0')}`,
          publicId: `K7QF-${i}`
        })
      )
    let commits = 0
    const timedRender = async (count: number): Promise<{ ms: number; unmount: () => void }> => {
      window.api = createMockApi({
        dossiers: { list: vi.fn().mockResolvedValue(makeMany(count)) }
      })
      const start = performance.now()
      const view = renderWithProviders(
        <Profiler id="dossiers" onRender={() => commits++}>
          <DossiersPage />
        </Profiler>,
        { route: { kind: 'dossiers' } }
      )
      await waitFor(() => expect(rowNames()).toHaveLength(count))
      return { ms: performance.now() - start, unmount: view.unmount }
    }
    ;(await timedRender(50)).unmount() // Aufwärmen
    const small = await timedRender(50)
    small.unmount()
    const large = await timedRender(500)
    expect(large.ms).toBeLessThan(Math.max(25 * small.ms, 250))
    expect(large.ms).toBeLessThan(15_000)

    const filter = field()
    commits = 0
    const filterStart = performance.now()
    fireEvent.change(filter, { target: { value: 'nachname42' } })
    await waitFor(() => expect(rowNames()).toHaveLength(10))
    const filterMs = performance.now() - filterStart
    console.log(
      `[DossiersPage] 50 Zeilen ${small.ms.toFixed(0)} ms, 500 Zeilen ${large.ms.toFixed(0)} ms, Filtern ${filterMs.toFixed(0)} ms`
    )
    expect(filterMs).toBeLessThan(Math.max(large.ms, 250))
    // Ein Tastendruck: Eingabe sofort, gefilterte Liste nachgezogen (useDeferredValue) —
    // höchstens wenige Durchläufe, kein Durchlauf pro Zeile
    expect(commits).toBeLessThanOrEqual(3)
  }, 60_000)
})
