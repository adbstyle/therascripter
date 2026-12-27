import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DossierPage from '../DossierPage'
import NotePage from '../NotePage'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { makeDossier, makeDossierListItem } from '../../test/dossierFixtures'
import { resetDossierDrafts } from '../../stores/dossierDrafts'

/**
 * #290 — die rechte Seitenleiste ist in allen Detailansichten dieselbe.
 * Die Sitzung deckt `ReviewEditor.open.test.tsx` mit ab.
 */

type RoCallback = (entries: Array<{ contentRect: { width: number } }>) => void
let callbacks: RoCallback[] = []
/** Gespeicherte Einstellungen, über einen Neustart der Ansicht hinweg. */
let store: Record<string, unknown> = {}

const toggle = (): HTMLElement => screen.getByRole('button', { name: 'Übersicht ein-/ausblenden' })
const panel = (): HTMLElement => screen.getByRole('complementary', { name: 'Übersicht' })
const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })

async function resize(width: number): Promise<void> {
  await act(async () => {
    for (const cb of callbacks) cb([{ contentRect: { width } }])
  })
}

async function renderDossier(update = vi.fn().mockResolvedValue({ ok: true, duplicates: [] })) {
  window.api = createMockApi({
    settings: {
      get: vi.fn(async (key: string) => store[key]) as never,
      set: vi.fn(async (key: string, value: unknown) => {
        store[key] = value
      }) as never
    },
    dossiers: {
      get: vi.fn().mockResolvedValue(makeDossier()),
      list: vi.fn().mockResolvedValue([makeDossierListItem({ entryCount: 0 })]),
      update
    }
  })
  const view = renderWithProviders(<DossierPage dossierId="d1" />, {
    route: { kind: 'dossier', dossierId: 'd1' }
  })
  await screen.findByRole('heading', { name: 'Lukas Hofer' })
  await screen.findByLabelText('Diagnosen')
  return { ...view, update, user: userEvent.setup() }
}

const shown = (): Promise<void> =>
  waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'))

beforeEach(() => {
  store = {}
  callbacks = []
  resetDossierDrafts()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: RoCallback) {
        callbacks.push(cb)
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Rechte Seitenleiste im Patientendossier (#290)', () => {
  it('steht getönt und 340 px breit neben Kopf und Verlauf über die ganze Höhe (AK 1)', async () => {
    await renderDossier()
    await shown()
    expect(panel()).toHaveClass('bg-surface-1', 'w-[340px]', 'h-full')
    const frame = panel().parentElement!
    const content = frame.previousElementSibling as HTMLElement
    expect(content).toContainElement(screen.getByRole('heading', { name: 'Lukas Hofer' }))
    expect(content).toContainElement(screen.getByRole('region', { name: 'Verlauf' }))
    // Der Inhalt scrollt, die Leiste nicht
    expect(content).toHaveClass('overflow-y-auto')
    expect(content).not.toContainElement(panel())
  })

  it('führt Stammdaten, Personen und Literatur je in einem Tab und beginnt beim ersten (AK 2/4, PC 6)', async () => {
    const first = await renderDossier()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Stammdaten',
      'Personen',
      'Literatur'
    ])
    expect(tab(/^Stammdaten/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(screen.getByLabelText('Diagnosen'))

    await first.user.click(tab(/Personen/))
    expect(screen.getByRole('tabpanel')).toContainElement(
      screen.getByRole('region', { name: 'Personen' })
    )
    first.unmount()

    await renderDossier()
    expect(tab(/^Stammdaten/)).toHaveAttribute('aria-selected', 'true')
  })

  it('ist ohne frühere Wahl eingeblendet, auch wenn sie vor dem Update ausgeblendet war (PC 1/7)', async () => {
    store = { reviewPanelOpen: false }
    await renderDossier()
    await shown()
    expect(window.api.settings.set).not.toHaveBeenCalled()
  })

  it('merkt sich Aus- und Einblenden über einen Neustart (AK 5, PC 2)', async () => {
    const first = await renderDossier()
    await shown()
    await first.user.click(toggle())
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    expect(panel()).toHaveAttribute('inert')
    expect(store).toEqual({ sidePanelOpen: false })
    first.unmount()

    const second = await renderDossier()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    await second.user.click(toggle())
    expect(panel()).not.toHaveAttribute('inert')
    expect(store).toEqual({ sidePanelOpen: true })
  })

  it('liegt bei schmalem Fenster auf Wunsch über dem Inhalt, die Wahl bleibt (PC 3)', async () => {
    const { user } = await renderDossier()
    await resize(552)
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    const frame = panel().parentElement!
    expect(frame).toHaveClass('absolute', 'hidden')

    await user.click(toggle())
    expect(frame).not.toHaveClass('hidden')
    expect(document.activeElement).toBe(panel())

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(frame).toHaveClass('hidden')
    expect(document.activeElement).toBe(toggle())
    expect(window.api.settings.set).not.toHaveBeenCalled()
  })

  it('behält Eingaben beim Tabwechsel und beim Ausblenden (PC 4)', async () => {
    const { user } = await renderDossier()
    await shown()
    await user.click(tab(/Personen/))
    await user.click(screen.getByRole('button', { name: 'Person hinzufügen' }))
    const role = within(screen.getByRole('group', { name: 'Neue Person' })).getByRole('textbox')
    await user.type(role, 'Mutter')
    await user.click(tab(/^Stammdaten/))
    const note = screen.getByLabelText('Notiz')
    await user.clear(note)
    await user.type(note, 'neu')
    await user.click(toggle())
    await user.click(toggle())
    expect(screen.getByLabelText('Notiz')).toHaveValue('neu')
    await user.click(tab(/Personen/))
    expect(role).toHaveValue('Mutter')
  })

  it('zeigt einen Speicherfehler auch bei verdecktem Tab und ausgeblendeter Leiste (PC 5)', async () => {
    const { user } = await renderDossier()
    await shown()
    await user.clear(screen.getByLabelText(/^Nachname/))
    await waitFor(() => expect(tab(/Stammdaten \(Nicht gespeichert\)/)).toBeInTheDocument())
    const message = 'Die Stammdaten sind nicht gespeichert.'
    expect(screen.queryByText(message)).toBeNull()

    await user.click(tab(/Personen/))
    expect(screen.getByText(message)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stammdaten anzeigen' }))
    expect(tab(/^Stammdaten/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText(message)).toBeNull()

    await user.click(toggle())
    expect(screen.getByText(message)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stammdaten anzeigen' }))
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(message)).toBeNull()
  })
})

describe('Rechte Seitenleiste in der Notiz (#290)', () => {
  it('reicht neben dem Kopfbereich nach oben und übernimmt die gemerkte Wahl (AK 1, PC 2)', async () => {
    store = { sidePanelOpen: false }
    window.api = createMockApi({
      settings: {
        get: vi.fn(async (key: string) => store[key]) as never,
        set: vi.fn().mockResolvedValue(undefined)
      },
      notes: {
        get: vi.fn().mockResolvedValue({
          id: 'n1',
          createdAt: '2026-11-10T09:00:00.000Z',
          dossiers: [],
          text: 'Hallo',
          doc: null,
          entityMap: {},
          title: null,
          titleSnapshot: null,
          unchecked: false,
          rev: 1,
          processedAt: null,
          processedWithModels: null
        })
      }
    })
    renderWithProviders(<NotePage noteId="n1" onBack={vi.fn()} onOpenDossier={vi.fn()} />, {
      route: { kind: 'note', noteId: 'n1' }
    })
    await screen.findByRole('button', { name: 'Notiz löschen' })
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2))
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')
    const content = panel().parentElement!.previousElementSibling as HTMLElement
    expect(content).toContainElement(screen.getByRole('button', { name: 'Notiz löschen' }))
    expect(content).toContainElement(screen.getByTestId('note-scroll'))
  })
})
