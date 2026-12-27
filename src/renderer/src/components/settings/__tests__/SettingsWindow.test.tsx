import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { SettingsHost } from '../SettingsHost'
import { SearchHost } from '../../search/SearchHost'
import TitleBar from '../../shell/TitleBar'
import { DialogShell } from '../../DialogShell'
import { useNavigation } from '../../../navigation/navigation'
import { useWorkspaceActions } from '../../../contexts/workspaceActions'
import { routeKey } from '../../../navigation/routes'
import { renderWithProviders } from '../../../test/renderWithProviders'
import {
  createMockApi,
  emitApiEvent,
  makeAiOverview,
  makeAiRequest,
  makeSession
} from '../../../test/mockApi'
import { _resetSearchSessionForTests } from '../../../stores/searchSession'
import {
  _resetSettingsWindowForTests,
  openSettings,
  settingsWindow
} from '../../../stores/settingsWindow'
import { consumeLiveCardFocus } from '../../../stores/liveCardFocus'

const rec = vi.hoisted(() => ({ recording: false }))

vi.mock('../../../hooks/useRecording', async () => {
  const { createValueStore } = await import('../../../utils/valueStore')
  const level = createValueStore(0)
  const duration = createValueStore(61)
  return {
    useRecording: () => ({
      isRecording: rec.recording,
      sessionId: rec.recording ? 'rec-1' : null,
      level,
      duration,
      error: null,
      startRecording: vi.fn(),
      stopRecording: vi.fn()
    })
  }
})

/** Die Seite unter dem Fenster: eigener Esc-Handler wie im Editor. */
function Page({ onPageEscape }: { onPageEscape: () => void }): React.JSX.Element {
  const { route, navigate } = useNavigation()
  const [dialog, setDialog] = useState(false)
  const { importPdfs } = useWorkspaceActions()
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onPageEscape()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onPageEscape])
  return (
    <div>
      <p data-testid="route">{routeKey(route)}</p>
      <button onClick={() => navigate({ kind: 'dossiers' })}>Zur Übersicht</button>
      <button onClick={() => openSettings()}>Öffnen</button>
      <button onClick={() => void importPdfs(['/tmp/a.pdf'])}>PDF importieren</button>
      <button onClick={() => setDialog(true)}>Dialog öffnen</button>
      {dialog && (
        <DialogShell ariaLabel="Dialog" onDismiss={() => setDialog(false)}>
          <button onClick={() => setDialog(false)}>Dialog schliessen</button>
        </DialogShell>
      )}
    </div>
  )
}

const onPageEscape = vi.fn()

function renderWindow() {
  renderWithProviders(
    <>
      <TitleBar />
      <Page onPageEscape={onPageEscape} />
      <SearchHost />
      <SettingsHost />
    </>
  )
  return userEvent.setup()
}

const settings = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'Einstellungen' })
const openViaMenu = (): void => act(() => emitApiEvent(window.api, 'nav.onOpenSettings'))
const route = (): string => screen.getByTestId('route').textContent ?? ''
const section = (name: string): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Bereiche der Einstellungen' })).getByRole(
    'button',
    { name: new RegExp(`^${name}`) }
  )

beforeEach(() => {
  _resetSettingsWindowForTests()
  _resetSearchSessionForTests()
  onPageEscape.mockClear()
  rec.recording = false
  window.api = createMockApi()
})

describe('Einstellungsfenster', () => {
  it('nimmt beim Öffnen den Fokus und gibt ihn beim Schliessen zurück', async () => {
    const user = renderWindow()
    const opener = screen.getByRole('button', { name: 'Öffnen' })
    await user.click(opener)
    expect(settings()).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Einstellungen schliessen' }))
    expect(settings()).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('hält Tab und Shift-Tab im Fenster', async () => {
    const user = renderWindow()
    openViaMenu()
    await user.tab({ shift: true })
    expect(settings()).toContainElement(document.activeElement as HTMLElement)
  })

  it('merkt sich den zuletzt gezeigten Bereich', async () => {
    const user = renderWindow()
    openViaMenu()
    expect(screen.getByRole('heading', { level: 2, name: 'Sperrliste' })).toBeInTheDocument()
    await user.click(section('Darstellung'))
    expect(section('Darstellung')).toHaveAttribute('aria-current', 'page')

    await user.keyboard('{Escape}')
    openViaMenu()
    expect(screen.getByRole('heading', { level: 2, name: 'Darstellung' })).toBeInTheDocument()
  })

  it('behält beim Bereichswechsel per Tastatur den Fokus in der Liste', async () => {
    const user = renderWindow()
    openViaMenu()
    section('Darstellung').focus()
    await user.keyboard('{Enter}')
    expect(section('Darstellung')).toHaveFocus()
    await user.tab()
    expect(section('Modelle')).toHaveFocus()
  })

  it('setzt den Fokus aufs Fenster, wenn der Bereich samt Fokus ersetzt wird', async () => {
    renderWindow()
    openViaMenu()
    const add = await screen.findByRole('button', { name: 'Begriff hinzufügen' })
    act(() => add.focus())
    act(() => openSettings('darstellung'))
    expect(settings()).toHaveFocus()
  })

  it('macht den Inhalt für die Tastatur erreichbar', () => {
    renderWindow()
    act(() => openSettings('neuerungen'))
    expect(screen.getByRole('region', { name: 'Inhalt: Neuerungen' })).toHaveAttribute(
      'tabindex',
      '0'
    )
  })

  it('Esc: zuerst der Dialog im Fenster, dann das Fenster — die Seite darunter merkt nichts', async () => {
    const user = renderWindow()
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }))
    openViaMenu()
    await user.click(await screen.findByRole('button', { name: 'Begriff hinzufügen' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(2)

    await user.keyboard('{Escape}')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(settings()).not.toBeNull()
    onPageEscape.mockClear()

    await user.keyboard('{Escape}')
    expect(settings()).toBeNull()
    expect(onPageEscape).not.toHaveBeenCalled()
    expect(route()).toBe('dossiers')
  })

  it('Esc bei offenem Menü im Fenster schliesst das Fenster nicht', () => {
    renderWindow()
    openViaMenu()
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    settings()!.appendChild(menu)

    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(settings()).not.toBeNull()

    menu.remove()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(settings()).toBeNull()
  })

  it('schliesst bei Klick auf den Schleier, nicht beim Ziehen aus dem Fenster', async () => {
    const user = renderWindow()
    openViaMenu()
    const scrim = screen.getByTestId('settings-scrim')

    await user.pointer([
      { keys: '[MouseLeft>]', target: screen.getByText('Einstellungen') },
      { target: scrim },
      { keys: '[/MouseLeft]', target: scrim }
    ])
    expect(settings()).not.toBeNull()

    await user.click(scrim)
    expect(settings()).toBeNull()
  })

  it('⌘, öffnet nicht über einem anderen Dialog', async () => {
    const user = renderWindow()
    await user.click(screen.getByRole('button', { name: 'Dialog öffnen' }))
    openViaMenu()
    expect(settings()).toBeNull()
  })

  it('⌘, schliesst die Suche und öffnet die Einstellungen', async () => {
    renderWindow()
    act(() => emitApiEvent(window.api, 'nav.onCommand', 'search'))
    openViaMenu()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(settings()).not.toBeNull()
  })

  it('⌘K schliesst die Einstellungen und öffnet die Suche', () => {
    renderWindow()
    openViaMenu()
    act(() => emitApiEvent(window.api, 'nav.onCommand', 'search'))
    expect(settings()).toBeNull()
    expect(screen.getByRole('combobox')).toHaveFocus()
  })

  it('sperrt ‹ › und ⌘[, solange es offen ist', async () => {
    const user = renderWindow()
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }))
    const back = screen.getByRole('button', { name: 'Zurück' })
    expect(back).toBeEnabled()

    openViaMenu()
    expect(back).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Vorwärts' })).toBeDisabled()
    act(() => emitApiEvent(window.api, 'nav.onCommand', 'back'))
    expect(route()).toBe('dossiers')
  })

  it('bleibt offen, wenn die Seite darunter wechselt (z. B. nach einem PDF-Import)', () => {
    renderWindow()
    openViaMenu()
    fireEvent.click(screen.getByText('Zur Übersicht'))
    expect(route()).toBe('dossiers')
    expect(settings()).not.toBeNull()
  })

  it('lässt die Seite darunter nach einem PDF-Import stehen', async () => {
    window.api.import.pdf = vi.fn().mockResolvedValue({
      sessions: [makeSession({ id: 'p1', type: 'pdf', status: 'queued' })],
      unassigned: [],
      failed: []
    })
    const user = renderWindow()
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }))
    openViaMenu()

    await act(async () => fireEvent.click(screen.getByText('PDF importieren')))
    expect(window.api.import.pdf).toHaveBeenCalled()
    expect(route()).toBe('dossiers')
    expect(settings()).not.toBeNull()
  })

  it('zeigt Zähler und Hinweispunkte in der Bereichsliste', async () => {
    window.api.ai.overview = vi
      .fn()
      .mockResolvedValue(makeAiOverview({ requests: [makeAiRequest()] }))
    window.api.modelReconcile.getEvents = vi
      .fn()
      .mockResolvedValue([{ id: 'e1', status: 'seen', group: 'asr' }])
    renderWindow()
    openViaMenu()
    await waitFor(() => expect(section('KI-Verbindungen')).toHaveAccessibleName(/1 offene Anfrage/))
    await waitFor(() => expect(section('Modelle')).toHaveAccessibleName(/Hinweis/))
    expect(section('Updates')).not.toHaveAccessibleName(/Hinweis/)
  })
})

describe('Einstellungsfenster während einer Aufnahme', () => {
  const pill = (): HTMLElement => screen.getByRole('button', { name: 'Zur laufenden Aufnahme' })

  beforeEach(() => {
    rec.recording = true
    consumeLiveCardFocus()
  })

  it('zeigt die Dauer und schliesst auf der Sitzungsliste nur das Fenster', async () => {
    const user = renderWindow()
    openViaMenu()
    expect(pill()).toHaveTextContent('00:01:01')

    await user.click(pill())
    expect(settingsWindow.get().open).toBe(false)
    expect(route()).toBe('sessions')
    expect(consumeLiveCardFocus()).toBe(false)
  })

  it('führt von einer anderen Seite zur Sitzungsliste und zur Live-Karte', async () => {
    const user = renderWindow()
    await user.click(screen.getByRole('button', { name: 'Zur Übersicht' }))
    openViaMenu()

    await user.click(pill())
    expect(settings()).toBeNull()
    expect(route()).toBe('sessions')
    expect(consumeLiveCardFocus()).toBe(true)
  })
})
