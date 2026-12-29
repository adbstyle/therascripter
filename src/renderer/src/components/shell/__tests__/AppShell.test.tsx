import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import AppShell from '../AppShell'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent, IDLE_APP_UPDATE, makeSession } from '../../../test/mockApi'
import { useRecordingState } from '../../../contexts/recording'
import type { Route } from '../../../navigation/routes'
import { _resetSettingsWindowForTests } from '../../../stores/settingsWindow'
import { resetPanelWidths } from '../../../stores/panelWidths'
import { _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'
import { PANEL_WIDTHS } from '../../../../../shared/constants/panel-widths'

// Aufnahme steuerbar ohne getUserMedia/AudioWorklet: ein kleiner Store, den
// startRecording/stopRecording umschalten. Pegel und Dauer bleiben ValueStores.
const rec = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const store = {
    recording: false,
    set(value: boolean) {
      store.recording = value
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    get: () => store.recording
  }
  return store
})

vi.mock('../../../hooks/useRecording', async () => {
  const { useState, useSyncExternalStore } = await import('react')
  const { createValueStore } = await import('../../../utils/valueStore')
  const startRecording = vi.fn(async () => rec.set(true))
  const stopRecording = vi.fn(async () => rec.set(false))
  const level = createValueStore(0)
  const duration = createValueStore(0)
  return {
    __mocks: { startRecording, stopRecording, level, duration },
    useRecording: () => {
      const isRecording = useSyncExternalStore(rec.subscribe, rec.get)
      const [error] = useState<string | null>(null)
      return {
        isRecording,
        sessionId: isRecording ? 'rec-1' : null,
        level,
        duration,
        error,
        startRecording,
        stopRecording
      }
    }
  }
})

// Editor durch eine schlanke Attrappe ersetzen: hier geht es um die Navigation
vi.mock('../../../views/ReviewEditor', () => ({
  default: ({ sessionId, onBack }: { sessionId: string; onBack: () => void }) => (
    <div>
      <p>Editor {sessionId}</p>
      <button onClick={onBack}>Editor verlassen</button>
    </div>
  )
}))

const recordingMocks = async () =>
  (
    (await import('../../../hooks/useRecording')) as unknown as {
      __mocks: {
        startRecording: ReturnType<typeof vi.fn>
        duration: { set: (v: number) => void }
      }
    }
  ).__mocks

const recordingSession = makeSession({ id: 'rec-1', title: 'Aufnahme', status: 'recording' })
const reviewSession = makeSession({ id: 's1', title: 'Erstgespräch' })

function renderShell(route?: Route) {
  return renderWithProviders(<AppShell />, { route })
}

beforeEach(() => {
  _resetSettingsWindowForTests()
  _resetViewModeStoreForTests()
  rec.set(false)
  window.api = createMockApi({
    sessions: { list: vi.fn().mockResolvedValue([reviewSession]) }
  })
  Element.prototype.scrollIntoView = vi.fn()
})

describe('AppShell — Seitenleiste und Titelleiste', () => {
  it('zeigt die Seitenleiste als benannte Navigation mit aktivem Eintrag', async () => {
    renderShell()
    const nav = await screen.findByRole('navigation', { name: 'Seitenleiste' })
    const transcriptions = within(nav).getByRole('button', { name: 'Einträge' })
    expect(transcriptions).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('button', { name: 'Einstellungen' })).toHaveAttribute(
      'aria-haspopup',
      'dialog'
    )
    expect(within(nav).getByRole('button', { name: 'Alle Patientendossiers' })).not.toHaveAttribute(
      'aria-current'
    )
  })

  it('beschriftet jeden Icon-Knopf und gibt ihm einen Tooltip', async () => {
    renderShell()
    const nav = await screen.findByRole('navigation', { name: 'Seitenleiste' })
    const banner = screen.getByRole('banner', { name: 'TheraScript' })
    const iconButtons = [
      ...within(banner).getAllByRole('button'),
      within(nav).getByRole('button', { name: 'PDF importieren' }),
      within(nav).getByRole('button', { name: 'Aufnahme starten' }),
      within(nav).getByRole('button', { name: 'Neues Patientendossier' })
    ]
    expect(iconButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Seitenleiste',
      'Zurück',
      'Vorwärts',
      'Pseudonymisiert',
      'Klartext',
      'PDF importieren',
      'Aufnahme starten',
      'Neues Patientendossier'
    ])
    for (const button of iconButtons) {
      expect(button.textContent).toBe('')
      expect(button.getAttribute('data-tooltip')).toContain(button.getAttribute('aria-label'))
      expect(button).not.toHaveAttribute('title')
    }
    expect(iconButtons[0]).toHaveAttribute('data-tooltip', 'Seitenleiste ein-/ausblenden')
    expect(iconButtons[0]).toHaveAttribute('data-tooltip-keys', '⌃⌘S')
    expect(iconButtons.slice(0, 3).map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual([
      'Control+Meta+S',
      'Meta+[',
      'Meta+]'
    ])
  })

  it('zeigt die Ansicht nur bei offener Seitenleiste und behält dabei die Wahl', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Klartext' }))

    await user.click(screen.getByRole('button', { name: 'Seitenleiste' }))
    expect(screen.queryByRole('group', { name: 'Ansicht' })).not.toBeInTheDocument()

    const marked = screen.getByRole('button', { name: 'Seitenleiste — Klartext' })
    expect(within(marked).getByTestId('plain-view-dot')).toBeInTheDocument()
    await user.click(marked)
    expect(screen.getByRole('button', { name: 'Klartext' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('plain-view-dot')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert' }))
    await user.click(screen.getByRole('button', { name: 'Seitenleiste' }))
    expect(screen.queryByTestId('plain-view-dot')).not.toBeInTheDocument()
  })

  it('zeigt eingeklappt Aufnahme und Klartext nebeneinander am Knopf', async () => {
    window.api = createMockApi({
      nav: { initialSidebarOpen: false },
      viewMode: { initial: 'plain' }
    })
    _resetViewModeStoreForTests()
    rec.set(true)
    renderShell({ kind: 'dossiers' })
    const button = await screen.findByRole('button', {
      name: 'Seitenleiste — Aufnahme läuft, Klartext'
    })
    expect(within(button).getByTestId('recording-dot')).toBeInTheDocument()
    expect(within(button).getByTestId('plain-view-dot')).toBeInTheDocument()
  })

  it('hält die Titelleiste als Zieh-Bereich und nimmt alle Knöpfe davon aus', async () => {
    renderShell()
    const banner = await screen.findByRole('banner', { name: 'TheraScript' })
    expect(banner).toHaveClass('titlebar-drag')
    const buttons = within(banner).getAllByRole('button')
    expect(buttons.length).toBeGreaterThanOrEqual(5)
    for (const button of buttons) {
      expect(button.closest('.titlebar-no-drag')).not.toBeNull()
    }
  })

  it('zeigt keine Wortmarke', async () => {
    renderShell()
    const banner = await screen.findByRole('banner', { name: 'TheraScript' })
    expect(banner).not.toHaveTextContent('TheraScript')
  })

  it('lässt die Inhaltsspalte bei offener Seitenleiste ganz oben beginnen', async () => {
    renderShell()
    const banner = await screen.findByRole('banner', { name: 'TheraScript' })
    const strip = screen.getByTestId('window-drag-strip')
    expect(strip).toHaveClass('titlebar-drag', 'pointer-events-none', 'h-11')
    // Nur so schneiden die no-drag-Elemente Löcher in den Streifen
    expect(strip.compareDocumentPosition(banner)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    // Die Kopfzeile liegt über der Seitenleiste und schiebt nichts nach unten
    expect(banner).toHaveClass('absolute')
    expect(banner).toHaveStyle({ width: `${PANEL_WIDTHS.sidebar.default}px` })
    expect(screen.getByTestId('page-scroll').parentElement).toHaveClass('[--bar-start:24px]')
  })

  it('fügt eingeklappt keine eigene Zeile ein: die Knöpfe liegen über der Seitenzeile', async () => {
    window.api = createMockApi({ nav: { initialSidebarOpen: false } })
    renderShell()
    const banner = await screen.findByRole('banner', { name: 'TheraScript' })
    expect(screen.getByTestId('window-drag-strip')).toHaveClass('h-11')
    expect(banner).toHaveClass('absolute', 'border-transparent')
    expect(banner).not.toHaveClass('bg-surface-0', 'bg-surface-1')
    expect(banner).not.toHaveAttribute('style')
    expect(screen.getByTestId('page-scroll').parentElement).toHaveClass(
      '[--bar-start:var(--bar-start-collapsed)]',
      '[--bar-start-collapsed:194px]'
    )
    expect(screen.getAllByTestId('page-bar')).toHaveLength(1)
  })

  it.each<Route>([
    { kind: 'sessions' },
    { kind: 'session', sessionId: 's1' },
    { kind: 'note', noteId: 'weg' },
    { kind: 'dossiers' },
    { kind: 'dossier', dossierId: 'weg' },
    { kind: 'dossierSearch', dossierId: 'weg' },
    { kind: 'literature' },
    { kind: 'literatureWork', workId: 'weg' },
    { kind: 'literatureSearch' }
  ])('hat auf der Seite $kind genau eine Seitenzeile', async (route) => {
    renderShell(route)
    // Der Editor ist hier eine Attrappe; seine Zeile prüfen die ReviewEditor-Tests
    const bars = route.kind === 'session' ? 0 : 1
    await waitFor(() => expect(screen.queryAllByTestId('page-bar')).toHaveLength(bars))
    await act(async () => {})
    expect(screen.queryAllByTestId('page-bar')).toHaveLength(bars)
  })

  it('behält beim Umschalten denselben Knopf samt Fokus', async () => {
    const user = userEvent.setup()
    renderShell()
    const button = await screen.findByRole('button', { name: 'Seitenleiste' })
    for (const pressed of ['false', 'true']) {
      await user.click(button)
      expect(button).toHaveAttribute('aria-pressed', pressed)
      expect(screen.getByRole('button', { name: 'Seitenleiste' })).toBe(button)
      expect(button).toHaveFocus()
    }
  })

  it.each([true, false])(
    'rückt im Vollbild die Knöpfe nach links und danach zurück (Leiste offen: %s)',
    async (sidebarOpen) => {
      window.api = createMockApi({ nav: { initialSidebarOpen: sidebarOpen } })
      renderShell()
      const banner = await screen.findByRole('banner', { name: 'TheraScript' })
      const column = screen.getByTestId('page-scroll').parentElement
      const button = screen.getByRole('button', { name: 'Seitenleiste' })
      const barStart = sidebarOpen
        ? '[--bar-start:24px]'
        : '[--bar-start:var(--bar-start-collapsed)]'
      const expectFullScreen = (fullScreen: boolean): void => {
        expect(banner).toHaveClass(fullScreen ? 'pl-2' : 'pl-3')
        expect(banner).not.toHaveClass(fullScreen ? 'pl-3' : 'pl-2')
        // Der Platzhalter der Ampeln
        expect(banner.querySelector(':scope > span[aria-hidden]') === null).toBe(fullScreen)
        expect(column).toHaveClass(barStart, `[--bar-start-collapsed:${fullScreen ? 114 : 194}px]`)
        expect(screen.getByRole('button', { name: 'Seitenleiste' })).toBe(button)
        expect(button).toHaveFocus()
      }
      button.focus()

      expectFullScreen(false)
      act(() => emitApiEvent(window.api, 'nav.onFullScreen', true))
      expectFullScreen(true)
      act(() => emitApiEvent(window.api, 'nav.onFullScreen', false))
      expectFullScreen(false)
    }
  )

  it('hat beim Start im Vollbild von Anfang an keinen Platz für die Ampeln', () => {
    window.api = createMockApi({
      nav: { initialSidebarOpen: false, isFullScreen: () => true }
    })
    renderShell()
    // Schon im ersten Render, ohne Ereignis aus dem Main-Prozess
    const banner = screen.getByRole('banner', { name: 'TheraScript' })
    expect(banner).toHaveClass('pl-2')
    expect(banner.querySelector(':scope > span[aria-hidden]')).toBeNull()
    expect(screen.getByTestId('page-scroll').parentElement).toHaveClass(
      '[--bar-start-collapsed:114px]'
    )
  })

  it('hält die min-h-0-Flex-Kette bis zum einzigen Scroll-Container', async () => {
    renderShell()
    const scroll = await screen.findByTestId('page-scroll')
    expect(scroll).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
    let node = scroll.parentElement
    while (node && !node.classList.contains('h-screen')) {
      expect(node).toHaveClass('min-h-0')
      node = node.parentElement
    }
    expect(node).not.toBeNull()
  })

  it('blendet die Seitenleiste per Knopf und per Menübefehl aus und ein und speichert das', async () => {
    const user = userEvent.setup()
    renderShell()
    await screen.findByRole('navigation', { name: 'Seitenleiste' })

    const toggle = screen.getByRole('button', { name: 'Seitenleiste' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await user.click(toggle)
    expect(screen.queryByRole('navigation', { name: 'Seitenleiste' })).not.toBeInTheDocument()
    expect(window.api.settings.set).toHaveBeenCalledWith('sidebarOpen', false)
    expect(screen.getByRole('button', { name: 'Seitenleiste' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )

    act(() => emitApiEvent(window.api, 'nav.onCommand', 'toggleSidebar'))
    expect(screen.getByRole('navigation', { name: 'Seitenleiste' })).toBeInTheDocument()
    expect(window.api.settings.set).toHaveBeenLastCalledWith('sidebarOpen', true)
  })

  it('startet ohne Aufblitzen mit der gespeicherten, synchron gelesenen Einstellung', () => {
    window.api = createMockApi({
      sessions: { list: vi.fn().mockResolvedValue([reviewSession]) },
      nav: { initialSidebarOpen: false }
    })
    renderShell()
    // Schon im ersten Render — ohne auf eine Antwort zu warten
    expect(screen.queryByRole('navigation', { name: 'Seitenleiste' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Seitenleiste' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(window.api.settings.get).not.toHaveBeenCalledWith('sidebarOpen')
  })

  it('zeigt die Seitenleiste ohne gespeicherten Wert sofort an', () => {
    renderShell()
    expect(screen.getByRole('navigation', { name: 'Seitenleiste' })).toBeInTheDocument()
  })

  it('geht mit ‹ und › durch die besuchten Seiten', async () => {
    const user = userEvent.setup()
    renderShell()
    const back = await screen.findByRole('button', { name: 'Zurück' })
    expect(back).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Alle Patientendossiers' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })
    ).toBeInTheDocument()

    await user.click(back)
    expect(await screen.findByRole('heading', { name: 'Einträge' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Vorwärts' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })
    ).toBeInTheDocument()
  })

  it('ist per Tastatur bedienbar', async () => {
    const user = userEvent.setup()
    renderShell()
    await screen.findByRole('navigation', { name: 'Seitenleiste' })
    const settings = screen.getByRole('button', { name: 'Einstellungen' })
    settings.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: 'Einstellungen' })).toBeInTheDocument()
  })

  it('führt über «Alle Patientendossiers» zur Übersicht und hält den Eintrag auf der Dossier-Seite aktiv (#204)', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      dossiers: {
        list: vi.fn().mockResolvedValue([
          {
            id: 'd1',
            firstName: 'Lukas',
            lastName: 'Hofer',
            publicId: 'K7QF-2M9X',
            birthDate: '1978-02-03',
            entryCount: 0,
            lastEntryDay: null
          }
        ]),
        get: vi.fn().mockResolvedValue({
          id: 'd1',
          firstName: 'Lukas',
          lastName: 'Hofer',
          publicId: 'K7QF-2M9X',
          birthDate: '1978-02-03',
          diagnoses: '',
          medication: '',
          note: '',
          createdAt: '2026-11-01T10:00:00.000Z',
          updatedAt: '2026-11-01T10:00:00.000Z'
        })
      }
    })
    renderShell()
    const nav = await screen.findByRole('navigation', { name: 'Seitenleiste' })
    const entry = within(nav).getByRole('button', { name: 'Alle Patientendossiers' })
    await user.click(entry)
    expect(await screen.findByRole('heading', { name: 'Patientendossiers' })).toBeInTheDocument()
    expect(entry).toHaveAttribute('aria-current', 'page')
    expect(entry.parentElement).toHaveClass('bg-surface-2')

    await user.click(await screen.findByRole('button', { name: 'Hofer, Lukas öffnen' }))
    expect(await screen.findByRole('heading', { name: 'Lukas Hofer' })).toBeInTheDocument()
    // Auf der Dossier-Seite bleibt der Bereich hervorgehoben, ist aber nicht «die» Seite
    expect(entry.parentElement).toHaveClass('bg-surface-2')
    expect(entry).not.toHaveAttribute('aria-current')
  })

  it('führt über «Fachliteratur» zur Übersicht und hebt den Eintrag hervor (#278)', async () => {
    const user = userEvent.setup()
    renderShell()
    const nav = screen.getByRole('navigation', { name: 'Seitenleiste' })
    const entry = within(nav).getByRole('button', { name: 'Fachliteratur' })
    await user.click(entry)
    expect(entry).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: 'Fachliteratur' })).toBeInTheDocument()
  })

  it('öffnet «Neues Patientendossier» über das + in der Seitenleiste und führt danach zum Dossier (#204)', async () => {
    const user = userEvent.setup()
    const created = {
      id: 'd-new',
      firstName: 'Anna',
      lastName: 'Meier',
      publicId: 'K7QF-2M9X',
      birthDate: null,
      diagnoses: '',
      medication: '',
      note: '',
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z'
    }
    window.api = createMockApi({
      dossiers: {
        create: vi.fn().mockResolvedValue({ ok: true, dossier: created }),
        get: vi.fn().mockResolvedValue(created)
      }
    })
    renderShell()
    const nav = await screen.findByRole('navigation', { name: 'Seitenleiste' })
    await user.click(within(nav).getByRole('button', { name: 'Neues Patientendossier' }))
    const dialog = await screen.findByRole('dialog', { name: 'Neues Patientendossier' })
    await user.type(within(dialog).getByLabelText(/Vorname/), 'Anna')
    await user.type(within(dialog).getByLabelText(/Nachname/), 'Meier')
    await user.click(within(dialog).getByRole('button', { name: 'Anlegen' }))

    expect(await screen.findByRole('heading', { name: 'Anna Meier' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('Patientendossier angelegt')).toBeInTheDocument()
  })
})

describe('AppShell — Verhalten wie vor dem Umbau', () => {
  it('führt beim Aufnahmestart zur Sitzungsliste', async () => {
    const user = userEvent.setup()
    renderShell({ kind: 'dossiers' })
    await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })

    window.api.sessions.list = vi.fn().mockResolvedValue([recordingSession, reviewSession])
    await user.click(screen.getByRole('button', { name: 'Aufnahme starten' }))

    expect((await recordingMocks()).startRecording).toHaveBeenCalled()
    expect(await screen.findByRole('heading', { name: 'Einträge' })).toBeInTheDocument()
  })

  it('führt während der Aufnahme über die Seitenleiste zurück zur Live-Karte', async () => {
    const user = userEvent.setup()
    rec.set(true)
    window.api.sessions.list = vi.fn().mockResolvedValue([recordingSession, reviewSession])
    renderShell({ kind: 'dossiers' })
    const nav = screen.getByRole('navigation', { name: 'Seitenleiste' })

    await user.click(within(nav).getByRole('button', { name: 'Einträge' }))

    expect(await screen.findByRole('button', { name: 'Aufnahme stoppen' })).toBeInTheDocument()
  })

  it('zeigt bei eingeklappter Seitenleiste die laufende Aufnahme am Knopf, bis sie stoppt', async () => {
    window.api = createMockApi({
      nav: { initialSidebarOpen: false },
      modelReconcile: {
        getEvents: vi.fn().mockResolvedValue([{ id: 'e1', status: 'pending' }])
      }
    })
    rec.set(true)
    renderShell({ kind: 'dossiers' })
    const banner = screen.getByRole('banner', { name: 'TheraScript' })

    expect(
      await within(banner).findByRole('button', {
        name: 'Seitenleiste — Aufnahme läuft, Automatische Anpassung — Hinweis in Modelle'
      })
    ).toBeInTheDocument()
    expect(within(banner).getByTestId('recording-dot')).toBeInTheDocument()

    act(() => rec.set(false))
    expect(within(banner).queryByTestId('recording-dot')).not.toBeInTheDocument()
    expect(
      within(banner).getByRole('button', {
        name: 'Seitenleiste — Automatische Anpassung — Hinweis in Modelle'
      })
    ).toBeInTheDocument()
  })

  it('zeigt den Consent-Hinweis einmal pro Aufnahme, auch nach einem Seitenwechsel nicht wieder', async () => {
    const user = userEvent.setup()
    window.api.settings.get = vi.fn(async (key: string) =>
      key === 'consentReminderShown' ? false : undefined
    )
    window.api.sessions.list = vi.fn().mockResolvedValue([recordingSession])
    renderShell()
    await screen.findByRole('heading', { name: 'Einträge' })

    await user.click(screen.getAllByRole('button', { name: 'Aufnahme starten' })[0])
    expect(await screen.findByText(/StGB/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Hinweis schliessen' }))
    expect(screen.queryByText(/StGB/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Alle Patientendossiers' }))
    await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })
    const nav = screen.getByRole('navigation', { name: 'Seitenleiste' })
    await user.click(within(nav).getByRole('button', { name: 'Einträge' }))
    await screen.findByRole('heading', { name: 'Einträge' })
    expect(screen.queryByText(/StGB/)).not.toBeInTheDocument()

    // Neue Aufnahme: der Hinweis kommt wieder
    act(() => rec.set(false))
    await user.click(screen.getAllByRole('button', { name: 'Aufnahme starten' })[0])
    expect(await screen.findByText(/StGB/)).toBeInTheDocument()
  })

  it('öffnet die Einstellungen über App-Menü und Tray, ohne die Seite zu wechseln', async () => {
    renderShell({ kind: 'dossiers' })
    await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })
    act(() => emitApiEvent(window.api, 'nav.onOpenSettings'))
    expect(await screen.findByRole('dialog', { name: 'Einstellungen' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Patientendossiers' })).toBeInTheDocument()
  })

  it('führt von der Update-Karte zu Einstellungen › Updates', async () => {
    const user = userEvent.setup()
    window.api.appUpdate.getState = vi
      .fn()
      .mockResolvedValue({ ...IDLE_APP_UPDATE, phase: 'available', version: '0.11.0' })
    renderShell()
    await user.click(await screen.findByRole('button', { name: /^Update verfügbar/ }))
    expect(await screen.findByRole('heading', { name: 'Updates' })).toBeInTheDocument()
  })

  it('zeigt ohne Update die Versionsnummer', async () => {
    renderShell()
    expect(await screen.findByText('v0.10.1')).toBeInTheDocument()
  })

  it('hebt nach dem Schliessen des Editors die zuletzt geöffnete Karte hervor', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Erstgespräch öffnen' }))
    await user.click(await screen.findByRole('button', { name: 'Editor verlassen' }))

    await screen.findByRole('heading', { name: 'Einträge' })
    await waitFor(() => {
      const card = document.querySelector('[data-session-id="s1"]')
      expect(card).toHaveClass('session-highlight')
    })
  })

  it('kehrt ohne Verlauf aus dem Editor zur Sitzungsliste zurück', async () => {
    const user = userEvent.setup()
    renderShell({ kind: 'session', sessionId: 's1' })
    await user.click(await screen.findByRole('button', { name: 'Editor verlassen' }))
    expect(await screen.findByRole('heading', { name: 'Einträge' })).toBeInTheDocument()
  })

  it('schliesst eine im Editor gelöschte Sitzung und entfernt sie aus dem Verlauf', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Erstgespräch öffnen' }))
    await screen.findByText('Editor s1')

    act(() => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: ['s1'] }))
    await screen.findByRole('heading', { name: 'Einträge' })
    expect(screen.getByRole('button', { name: 'Vorwärts' })).toBeDisabled()
  })

  it('importiert PDFs über den Knopf im Seitenkopf und in der Seitenleiste', async () => {
    const user = userEvent.setup()
    window.api.import.showPDFDialog = vi.fn().mockResolvedValue(['/tmp/a.pdf'])
    renderShell()
    await screen.findByRole('heading', { name: 'Einträge' })

    const sidebarButton = screen.getByRole('button', { name: 'PDF importieren' })
    await user.click(screen.getByRole('button', { name: 'Neu erfassen' }))
    await user.click(screen.getByRole('menuitem', { name: 'PDF importieren' }))
    await waitFor(() => expect(window.api.import.pdf).toHaveBeenCalledWith(['/tmp/a.pdf']))

    await user.click(sidebarButton)
    await waitFor(() => expect(window.api.import.pdf).toHaveBeenCalledTimes(2))
  })

  it('zeigt die Hinweise zu blockierten Werkzeugen und zum Mikrofon in der Inhaltsspalte', async () => {
    window.api.toolHealth.getState = vi.fn().mockResolvedValue({
      status: 'blocked',
      tools: ['python'],
      bundlePath: '/Applications/Therascript.app'
    })
    window.api.microphone.getState = vi
      .fn()
      .mockResolvedValue({ status: 'not-determined', previouslyGranted: true })
    renderShell()
    expect(await screen.findByText(/Betroffen:/)).toBeInTheDocument()
    expect(
      await screen.findByText(/braucht Therascript die Mikrofon-Berechtigung/)
    ).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Seitenleiste' })).not.toContainElement(
      screen.getByText(/Betroffen:/)
    )
    // Unter der Seitenzeile, nicht darüber
    const bar = screen.getByTestId('page-bar')
    expect(bar.parentElement).toContainElement(screen.getByText(/Betroffen:/))
    expect(bar.compareDocumentPosition(screen.getByText(/Betroffen:/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  })

  it('zeigt die Neuerungen erst nach den Start-Hinweisen und nie in eine Aufnahme (#151 AK 3)', async () => {
    const user = userEvent.setup()
    window.api.whatsNew.state = vi.fn().mockResolvedValue({ version: '0.12.2', autoShow: true })
    window.api.microphone.getState = vi
      .fn()
      .mockResolvedValue({ status: 'not-determined', previouslyGranted: true })
    renderShell()
    expect(
      await screen.findByText(/braucht Therascript die Mikrofon-Berechtigung/)
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Aufnahme starten' })[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => rec.set(false))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('rendert die Shell nicht bei jedem Pegel- oder Dauerwert neu (ValueStores)', async () => {
    rec.set(true)
    window.api.sessions.list = vi.fn().mockResolvedValue([recordingSession])
    let renders = 0
    function Probe(): null {
      useRecordingState()
      const count = useRef(0)
      count.current++
      renders = count.current
      return null
    }
    renderWithProviders(
      <>
        <AppShell />
        <Probe />
      </>,
      { route: { kind: 'sessions' } }
    )
    await screen.findByRole('button', { name: 'Aufnahme stoppen' })
    // Die Karte abonniert die Dauer in einem Effekt; erst danach kommt set() an
    await act(async () => {})
    const before = renders
    const { duration } = await recordingMocks()
    act(() => {
      for (let s = 1; s <= 30; s++) duration.set(s)
    })
    expect(screen.getByText('00:00:30')).toBeInTheDocument()
    expect(renders).toBe(before)
  })
})

describe('AppShell — Befunde aus dem Review', () => {
  it('zeigt eingeklappt den Update-Chip in der Seitenzeile und den Hinweispunkt am Knopf', async () => {
    const user = userEvent.setup()
    window.api = createMockApi({
      sessions: { list: vi.fn().mockResolvedValue([reviewSession]) },
      nav: { initialSidebarOpen: false },
      appUpdate: {
        getState: vi
          .fn()
          .mockResolvedValue({ ...IDLE_APP_UPDATE, phase: 'ready', version: '0.11.0' })
      },
      modelReconcile: {
        getEvents: vi.fn().mockResolvedValue([{ id: 'e1', status: 'pending' }])
      }
    })
    renderShell()
    const banner = screen.getByRole('banner', { name: 'TheraScript' })
    const bar = screen.getByTestId('page-bar')
    const chip = await within(bar).findByRole('button', { name: 'Update bereit' })
    expect(
      await within(banner).findByRole('button', {
        name: 'Seitenleiste — Automatische Anpassung — Hinweis in Modelle'
      })
    ).toHaveAttribute('aria-pressed', 'false')

    await user.click(chip)
    expect(await screen.findByRole('heading', { name: 'Updates' })).toBeInTheDocument()

    // Eingeblendet: die Hinweise stehen wieder nur im Fuss der Seitenleiste
    await user.click(within(banner).getByRole('button', { name: /^Seitenleiste/ }))
    const nav = screen.getByRole('navigation', { name: 'Seitenleiste' })
    expect(
      within(screen.getByTestId('page-bar')).queryByRole('button', { name: 'Update bereit' })
    ).not.toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: 'Seitenleiste' })).toBeInTheDocument()
    // Der Fuss der Seitenleiste lädt den Update-Stand beim Einblenden neu (asynchron)
    expect(
      await within(nav).findByRole('button', { name: /^Update installieren/ })
    ).toBeInTheDocument()
    expect(
      await within(nav).findByLabelText('Automatische Anpassung — Hinweis in Modelle')
    ).toBeInTheDocument()
  })

  it('stellt nach dem Zurückgehen auch die Position der Dossier-Übersicht wieder her', async () => {
    const user = userEvent.setup()
    renderShell({ kind: 'dossiers' })
    await screen.findByText('Noch keine Patientendossiers')
    const scroll = screen.getByTestId('page-content-scroll')
    scroll.scrollTop = 300
    scroll.dispatchEvent(new Event('scroll'))
    await user.click(screen.getByRole('button', { name: 'Einträge' }))
    await screen.findByRole('heading', { level: 1, name: 'Einträge' })
    await user.click(screen.getByRole('button', { name: 'Zurück' }))
    await screen.findByText('Noch keine Patientendossiers')
    await waitFor(() => expect(screen.getByTestId('page-content-scroll').scrollTop).toBe(300))
  })

  it('löst den Anker nur einmal ein — später zählt die gemerkte Position', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Erstgespräch öffnen' }))
    await user.click(await screen.findByRole('button', { name: 'Editor verlassen' }))
    await waitFor(() =>
      expect(document.querySelector('[data-session-id="s1"]')).toHaveClass('session-highlight')
    )

    // Weit scrollen, dann auf eine andere Seite und zurück
    const scroll = screen.getByTestId('page-content-scroll')
    scroll.scrollTop = 800
    scroll.dispatchEvent(new Event('scroll'))
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView)
    scrollIntoView.mockClear()
    await user.click(screen.getByRole('button', { name: 'Alle Patientendossiers' }))
    await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })
    await user.click(screen.getByRole('button', { name: 'Zurück' }))
    await screen.findByRole('button', { name: 'Erstgespräch öffnen' })

    expect(screen.getByTestId('page-content-scroll').scrollTop).toBe(800)
    expect(document.querySelector('[data-session-id="s1"]')).not.toHaveClass('session-highlight')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('wechselt bei offenem Dialog nicht per Menübefehl die Seite', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Alle Patientendossiers' }))
    await screen.findByRole('heading', { level: 1, name: 'Patientendossiers' })

    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    try {
      act(() => emitApiEvent(window.api, 'nav.onCommand', 'back'))
      act(() => emitApiEvent(window.api, 'nav.onCommand', 'toggleSidebar'))
      expect(
        screen.getByRole('heading', { level: 1, name: 'Patientendossiers' })
      ).toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Seitenleiste' })).toBeInTheDocument()
    } finally {
      dialog.remove()
    }
    act(() => emitApiEvent(window.api, 'nav.onCommand', 'back'))
    expect(await screen.findByRole('heading', { name: 'Einträge' })).toBeInTheDocument()
  })

  it('löst vor jedem Seitenwechsel den Fokus, damit Speichern-beim-Verlassen greift', async () => {
    const user = userEvent.setup()
    renderShell()
    await user.click(await screen.findByRole('button', { name: 'Erstgespräch öffnen' }))
    await screen.findByText('Editor s1')

    const input = document.createElement('input')
    const onBlur = vi.fn()
    input.addEventListener('blur', onBlur)
    document.body.appendChild(input)
    input.focus()
    try {
      act(() => emitApiEvent(window.api, 'nav.onCommand', 'back'))
      expect(onBlur).toHaveBeenCalledTimes(1)
      expect(await screen.findByRole('heading', { name: 'Einträge' })).toBeInTheDocument()
    } finally {
      input.remove()
    }
  })
})

describe('AppShell — Zuletzt geöffnet (#213)', () => {
  it('zeigt «Zuletzt geöffnet» in der Seitenleiste und merkt eine geöffnete Sitzung', async () => {
    const user = userEvent.setup()
    window.api.recent.list = vi
      .fn()
      .mockResolvedValue([{ kind: 'session', recording: false, session: reviewSession }])
    renderShell()
    const nav = await screen.findByRole('navigation', { name: 'Seitenleiste' })
    const recent = within(nav).getByRole('region', { name: 'Zuletzt geöffnet' })
    await user.click(await within(recent).findByRole('button', { name: 'Sitzung Erstgespräch' }))
    expect(await screen.findByText('Editor s1')).toBeInTheDocument()
    expect(window.api.recent.touch).toHaveBeenCalledWith({ kind: 'session', id: 's1' })
  })

  it('merkt auch bei ausgeblendeter Seitenleiste', async () => {
    window.api = createMockApi({
      nav: {
        initialSidebarOpen: false,
        onOpenSettings: vi.fn(() => () => {}),
        onCommand: vi.fn(() => () => {})
      }
    })
    renderShell({ kind: 'session', sessionId: 's1' })
    expect(screen.queryByRole('navigation', { name: 'Seitenleiste' })).not.toBeInTheDocument()
    await waitFor(() =>
      expect(window.api.recent.touch).toHaveBeenCalledWith({ kind: 'session', id: 's1' })
    )
  })
})

describe('AppShell — Breite der Seitenleiste', () => {
  const { min: MIN, default: DEFAULT, max: MAX } = PANEL_WIDTHS.sidebar
  const handle = (): HTMLElement =>
    screen.getByRole('separator', { name: 'Breite der Seitenleiste ändern' })
  const nav = (): HTMLElement => screen.getByRole('navigation', { name: 'Seitenleiste' })
  const frame = (): HTMLElement => handle().parentElement!
  const toggle = (): HTMLElement => screen.getByRole('button', { name: 'Seitenleiste' })
  /** jsdom kennt kein PointerEvent: MouseEvent mit denselben Feldern reicht. */
  const pointer = (type: string, clientX: number): void => {
    fireEvent(handle(), new MouseEvent(type, { bubbles: true, cancelable: true, clientX }))
  }
  const drag = (from: number, to: number): void => {
    pointer('pointerdown', from)
    pointer('pointermove', to)
    pointer('pointerup', to)
  }
  const key = (name: string, shiftKey = false): void => {
    fireEvent.keyDown(handle(), { key: name, shiftKey })
  }
  const expectWidth = (width: number): void => {
    expect(frame()).toHaveStyle({ width: `${width}px` })
  }
  const saved = (name = 'sidebarWidth'): unknown[] =>
    vi.mocked(window.api.settings.set).mock.calls.filter(([k]) => k === name)
  const expectCollapsed = (): void => {
    expect(screen.queryByRole('navigation', { name: 'Seitenleiste' })).not.toBeInTheDocument()
    expect(saved('sidebarOpen')).toEqual([['sidebarOpen', false]])
  }
  /** Zug von der Standardbreite auf die gewünschte Breite (ohne Loslassen). */
  const pull = (wanted: number): void => pointer('pointermove', 500 + wanted - DEFAULT)

  /** Rendert und lässt die ersten Ladevorgänge der Shell durchlaufen. */
  const open = async (): Promise<void> => {
    renderShell()
    await act(async () => {})
  }

  beforeEach(() => resetPanelWidths())

  it('zeigt die gemerkte Breite schon im ersten Bild', async () => {
    window.api = createMockApi({
      nav: { initialPanelWidths: { sidebar: MIN + 10, sidePanel: DEFAULT } }
    })
    await open()
    expectWidth(MIN + 10)
  })

  it('führt den Umschalter der Titelleiste mit der gezogenen Breite mit', async () => {
    await open()
    const zone = screen.getByRole('banner', { name: 'TheraScript' })
    expect(zone).toHaveStyle({ width: `${DEFAULT}px` })
    drag(500, 540)
    expect(zone).toHaveStyle({ width: `${DEFAULT + 40}px` })
  })

  it('wird nach rechts breiter, bleibt in den Grenzen und speichert einmal je Zug', async () => {
    await open()
    drag(500, 540)
    expectWidth(DEFAULT + 40)
    expect(saved()).toEqual([['sidebarWidth', DEFAULT + 40]])
    drag(500, 3000)
    expectWidth(MAX)
    expect(handle()).toHaveStyle({ cursor: 'w-resize' })
    drag(500, 500 - (MAX - MIN) - 50)
    expectWidth(MIN)
    expect(handle()).toHaveStyle({ cursor: 'e-resize' })
    fireEvent.doubleClick(handle())
    expectWidth(MIN)
  })

  it('klappt beim Ziehen unter die halbe Mindestbreite zu und wieder auf', async () => {
    window.api = createMockApi({
      nav: { initialPanelWidths: { sidebar: MIN + 40, sidePanel: DEFAULT } }
    })
    await open()
    const element = handle()
    pointer('pointerdown', 500 + MIN + 40 - DEFAULT)
    pull(MIN / 2)
    expectWidth(MIN)
    pull(MIN / 2 - 1)
    expect(frame()).toHaveStyle({ width: '0px' })
    // Daran hängt, dass der Seitentitel den Knöpfen der Kopfzeile ausweicht
    expect(frame()).toHaveAttribute('data-collapsed', 'true')
    expect(frame().nextElementSibling).toHaveClass(
      '[[data-collapsed]+&]:[--bar-start:var(--bar-start-collapsed)]',
      '[--bar-start-collapsed:194px]'
    )
    expect(nav()).toHaveAttribute('inert')
    expect(handle()).toBe(element)
    pull(MIN / 2)
    expectWidth(MIN)
    expect(frame()).not.toHaveAttribute('data-collapsed')
    expect(nav()).not.toHaveAttribute('inert')
    pointer('pointerup', 500)
    expect(saved()).toEqual([['sidebarWidth', MIN]])
    expect(saved('sidebarOpen')).toEqual([])
  })

  it('bleibt nach dem Loslassen zugeklappt und behält die Breite von vor dem Zug', async () => {
    await open()
    pointer('pointerdown', 500)
    pull(DEFAULT + 20)
    pull(0)
    pointer('pointerup', 0)
    expectCollapsed()
    expect(saved()).toEqual([])
    expect(document.body.style.cursor).toBe('')
    fireEvent.click(toggle())
    expectWidth(DEFAULT)
  })

  /** Klappt per Klick zu; die Uhr steht, damit die Klicksperre nicht in andere Tests reicht. */
  const clickCollapse = async (): Promise<void> => {
    await open()
    vi.useFakeTimers()
    drag(500, 503)
  }
  const expireClickGuard = (): void => {
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    vi.useRealTimers()
  }

  it('klappt bei einem Klick ohne Ziehen zu', async () => {
    await clickCollapse()
    expectCollapsed()
    expect(saved()).toEqual([])
    expireClickGuard()
  })

  it('verschluckt nach dem Zuklappen kurz die Klicks an derselben Stelle', async () => {
    const card = document.body.appendChild(document.createElement('button'))
    const types = ['pointerdown', 'mousedown', 'click', 'dblclick']
    const reached: string[] = []
    types.forEach((type) => card.addEventListener(type, () => reached.push(type)))
    const clickAt = (clientX: number): boolean[] =>
      types.map((type) =>
        fireEvent(card, new MouseEvent(type, { bubbles: true, cancelable: true, clientX }))
      )
    await clickCollapse()

    expect(clickAt(506)).toEqual([false, false, false, false])
    expect(reached).toEqual([])
    clickAt(520)
    expect(reached).toEqual(types)
    expireClickGuard()
    reached.length = 0
    clickAt(503)
    expect(reached).toEqual(types)
    card.remove()
  })

  it('bricht den Zug mit Esc ab, ohne zu speichern oder zuzuklappen', async () => {
    await open()
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    document.addEventListener('keydown', onKey, true)
    for (const wanted of [DEFAULT + 60, 0]) {
      pointer('pointerdown', 500)
      pull(wanted)
      expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false)
      expectWidth(DEFAULT)
      expect(nav()).not.toHaveAttribute('inert')
      expect(document.body.style.cursor).toBe('')
      expect(document.body.style.userSelect).toBe('')
      pull(wanted)
      pointer('pointerup', 500)
      expectWidth(DEFAULT)
    }
    // Auch ein Zug ohne Bewegung klappt nach Esc nicht zu
    pointer('pointerdown', 500)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    pointer('pointerup', 500)
    expect(nav()).toBeInTheDocument()
    expect(onKey).not.toHaveBeenCalled()
    expect(saved()).toEqual([])
    expect(saved('sidebarOpen')).toEqual([])

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onKey).toHaveBeenCalledTimes(2)
    window.removeEventListener('keydown', onKey)
    document.removeEventListener('keydown', onKey, true)
  })

  it('verschiebt mit den Tasten in Schritten', async () => {
    await open()
    key('ArrowRight')
    expectWidth(DEFAULT + 8)
    key('ArrowRight', true)
    expectWidth(DEFAULT + 40)
    key('ArrowLeft')
    expectWidth(DEFAULT + 32)
    key('End')
    expectWidth(MAX)
    key('Home')
    expectWidth(MIN)
    expect(saved().at(-1)).toEqual(['sidebarWidth', MIN])
  })

  it.each(['Enter', ' '])(
    'klappt mit «%s» zu und fokussiert den Knopf der Titelleiste',
    async (name) => {
      await open()
      handle().focus()
      key(name)
      expectCollapsed()
      expect(document.activeElement).toBe(toggle())
    }
  )

  it('stellt Zeiger und Textauswahl wieder her, wenn die Leiste beim Ziehen verschwindet', async () => {
    await open()
    pointer('pointerdown', 500)
    pointer('pointermove', 520)
    act(() => emitApiEvent(window.api, 'nav.onCommand', 'toggleSidebar'))
    expect(document.body.style.cursor).toBe('')
    expect(document.body.style.userSelect).toBe('')
    expect(saved()).toEqual([['sidebarWidth', DEFAULT + 20]])
  })

  it('begrenzt im schmalen Fenster nur die Anzeige', async () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: MIN + 330 + 5 } as DOMRect)
    window.api = createMockApi({
      nav: { initialPanelWidths: { sidebar: MAX, sidePanel: DEFAULT } }
    })
    await open()
    expectWidth(MIN + 5)
    drag(500, 600)
    expect(saved()).toEqual([])
    rect.mockRestore()
  })
})
