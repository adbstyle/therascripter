import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DossierPage from '../DossierPage'
import { SidebarCollapsedContext } from '../../components/shell/shellBarContext'
import NotePage from '../NotePage'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { makeDossier, makeDossierListItem } from '../../test/dossierFixtures'
import { resetDossierDrafts } from '../../stores/dossierDrafts'
import { resetPanelWidths } from '../../stores/panelWidths'
import { PANEL_WIDTHS } from '../../../../shared/constants/panel-widths'

const { min: MIN, default: DEFAULT } = PANEL_WIDTHS.sidePanel
const handle = (): HTMLElement =>
  screen.getByRole('separator', { name: 'Breite der Übersicht ändern' })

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

async function renderDossier(
  update = vi.fn().mockResolvedValue({ ok: true, duplicates: [] }),
  collapsed = false
) {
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
  const view = renderWithProviders(
    <SidebarCollapsedContext.Provider value={collapsed}>
      <DossierPage dossierId="d1" />
    </SidebarCollapsedContext.Provider>,
    { route: { kind: 'dossier', dossierId: 'd1' } }
  )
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
  resetPanelWidths()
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
  it('steht getönt und 370 px breit neben Kopf und Verlauf über die ganze Höhe (AK 1)', async () => {
    await renderDossier()
    await shown()
    expect(panel()).toHaveClass('bg-surface-1', 'h-full')
    expect(panel()).toHaveStyle({ width: `${DEFAULT}px` })
    const frame = panel().parentElement!
    const content = frame.previousElementSibling as HTMLElement
    expect(content).toContainElement(screen.getByRole('heading', { name: 'Lukas Hofer' }))
    expect(content).toContainElement(screen.getByRole('region', { name: 'Verlauf' }))
    // Der Inhalt scrollt, die Leiste nicht
    expect(within(content).getByTestId('page-content-scroll')).toHaveClass('overflow-y-auto')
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

  it.each([
    [false, 900, false],
    [true, 900, true],
    [true, 960, false]
  ])(
    'legt sich bei eingeklappter Seitenleiste 170 px früher über den Inhalt (%s, %i px)',
    async (collapsed, width, overlay) => {
      await renderDossier(undefined, collapsed)
      await shown()
      await resize(width)
      expect(panel().parentElement!.hasAttribute('data-overlay')).toBe(overlay)
    }
  )

  it('lässt als Überlagerung eingeklappt die Knöpfe ‹ › frei', async () => {
    const { user } = await renderDossier(undefined, true)
    await resize(520)
    await user.click(toggle())
    expect(handle()).toHaveAttribute('aria-valuemax', String(520 - 198))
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

describe('Breite der rechten Seitenleiste ziehen', () => {
  /** jsdom kennt kein PointerEvent: MouseEvent mit denselben Feldern reicht. */
  const pointer = (type: string, clientX: number, button = 0): void => {
    fireEvent(handle(), new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button }))
  }
  const drag = (from: number, to: number): void => {
    pointer('pointerdown', from)
    pointer('pointermove', to)
    pointer('pointerup', to)
  }
  const expectWidth = (width: number): void => {
    expect(panel()).toHaveStyle({ width: `${width}px` })
    expect(panel().parentElement).toHaveStyle({ width: `${width}px` })
  }
  const saved = (): unknown[] =>
    vi.mocked(window.api.settings.set).mock.calls.filter(([key]) => key === 'sidePanelWidth')
  const key = (name: string, shiftKey = false): void => {
    fireEvent.keyDown(handle(), { key: name, shiftKey })
  }

  it('wird nach links breiter, speichert einmal am Ende und räumt auf', async () => {
    await renderDossier()
    await shown()
    pointer('pointerdown', 500)
    expect(document.body.style.cursor).toBe('col-resize')
    expect(document.body.style.userSelect).toBe('none')
    pointer('pointermove', 480)
    pointer('pointermove', 460)
    expectWidth(DEFAULT + 40)
    expect(panel().parentElement!.className).not.toContain('transition')
    expect(saved()).toEqual([])
    pointer('pointerup', 460)
    expect(saved()).toEqual([['sidePanelWidth', DEFAULT + 40]])
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
  })

  it('bricht den Zug mit Esc ab, ohne zu speichern', async () => {
    await renderDossier()
    await shown()
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    pointer('pointerdown', 500)
    pointer('pointermove', 440)
    expectWidth(DEFAULT + 60)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
    expectWidth(DEFAULT)
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    pointer('pointermove', 400)
    pointer('pointerup', 400)
    expectWidth(DEFAULT)
    expect(saved()).toEqual([])
    expect(onKey).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onKey).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', onKey)
  })

  it('hat ohne bekannten Platz keine Obergrenze und endet nicht durch Ziehen', async () => {
    await renderDossier()
    await shown()
    expect(handle()).not.toHaveAttribute('aria-valuemax')
    drag(500, -500)
    expectWidth(DEFAULT + 1000)
    drag(500, 5000)
    expectWidth(MIN)
    expect(handle()).toHaveStyle({ cursor: 'w-resize' })
    expect(panel()).not.toHaveAttribute('inert')
  })

  it('verschiebt mit den Tasten in Schritten, mit Umschalt in grossen', async () => {
    await renderDossier()
    await shown()
    await resize(2000)
    key('ArrowLeft')
    expectWidth(DEFAULT + 24)
    key('ArrowLeft', true)
    expectWidth(DEFAULT + 144)
    key('ArrowRight')
    expectWidth(DEFAULT + 120)
    key('Home')
    expectWidth(MIN)
    key('End')
    expectWidth(2000 - 320)
    expect(handle()).toHaveAttribute('aria-valuenow', String(2000 - 320))
    expect(handle()).toHaveAttribute('aria-valuemin', String(MIN))
    expect(handle()).toHaveAttribute('aria-valuemax', String(2000 - 320))
    expect(handle()).toHaveStyle({ cursor: 'e-resize' })
    expect(saved().at(-1)).toEqual(['sidePanelWidth', 2000 - 320])
  })

  it('teilt mit Doppelklick, Enter und Leertaste hälftig', async () => {
    await renderDossier()
    await shown()
    await resize(1000)
    fireEvent.doubleClick(handle())
    expectWidth(500)
    key('Home')
    key('Enter')
    expectWidth(500)
    key('Home')
    key(' ')
    expectWidth(500)
    expect(saved().at(-1)).toEqual(['sidePanelWidth', 500])
  })

  it('ändert bei Klick, kleinster Bewegung und anderer Maustaste nichts', async () => {
    await renderDossier()
    await shown()
    drag(500, 500)
    drag(500, 497)
    pointer('pointerdown', 500, 2)
    pointer('pointermove', 400)
    expectWidth(DEFAULT)
    expect(saved()).toEqual([])
    expect(panel()).not.toHaveAttribute('inert')
  })

  it('begrenzt im schmalen Fenster nur die Anzeige und hat ausgeblendet keinen Griff', async () => {
    const { user } = await renderDossier()
    await shown()
    await resize(2000)
    key('End')
    // Unter 760 px liegt die Leiste als Überlagerung, dort bleiben nur 48 px frei
    await resize(700)
    await user.click(toggle())
    expectWidth(700 - 48)
    fireEvent.doubleClick(handle())
    expectWidth(350)
    await user.click(toggle())
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('lässt daneben 320 px für den Inhalt und behält die gemerkte Breite', async () => {
    await renderDossier()
    await shown()
    await resize(2000)
    key('End')
    await resize(900)
    expectWidth(900 - 320)
    await resize(2000)
    expectWidth(2000 - 320)
    expect(saved()).toHaveLength(1)
  })
})
