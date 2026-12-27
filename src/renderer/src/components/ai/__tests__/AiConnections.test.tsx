import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiSettings from '../AiSettings'
import { SettingsHost } from '../../settings/SettingsHost'
import { _resetSettingsWindowForTests, openSettings } from '../../../stores/settingsWindow'
import { pruneAiRequestDrafts } from '../../../stores/aiRequestDrafts'
import { renderWithProviders } from '../../../test/renderWithProviders'
import {
  createMockApi,
  emitApiEvent,
  makeAiConnection,
  makeAiOverview,
  makeAiRequest
} from '../../../test/mockApi'
import { makeDossierListItem } from '../../../test/dossierFixtures'
import type {
  AiConnection,
  AiDossierRight,
  AiOverview
} from '../../../../../shared/types/AiConnection'

const dossiers = [
  makeDossierListItem({
    id: 'd1',
    lastName: 'Berger',
    firstName: 'Anna',
    publicId: 'K7QF-2M9X'
  }),
  makeDossierListItem({ id: 'd2', lastName: 'Keller', firstName: 'Urs', publicId: 'R3TB-8WHC' })
]

const desktop = makeAiConnection({ id: 'c1', client: 'claude-desktop', name: 'Praxis' })
const code = makeAiConnection({ id: 'c2', client: 'claude-code', name: 'Terminal' })

let overview: AiOverview

function show(overrides: Partial<AiOverview> = {}): void {
  overview = makeAiOverview({ connections: [desktop], ...overrides })
  renderWithProviders(<AiSettings />)
}

/** Speichert wie der Main-Prozess: die nächste Übersicht trägt den neuen Stand. */
function saved(id: string, patch: Partial<AiConnection>): AiConnection {
  const connection = {
    ...overview.connections.find((c) => c.id === id)!,
    ...patch,
    updatedAt: new Date().toISOString()
  }
  overview = {
    ...overview,
    connections: overview.connections.map((c) => (c.id === id ? connection : c))
  }
  return connection
}

const button = (name: string): Promise<HTMLElement> => screen.findByRole('button', { name })

/** Umbenennen und Löschen liegen im «…»-Menü der Verbindung. */
async function choose(action: 'Umbenennen' | 'Löschen', name = 'Praxis'): Promise<void> {
  await userEvent.click(await button(`Weitere Aktionen für ${name}`))
  await userEvent.click(screen.getByRole('menuitem', { name: `${action}: ${name}` }))
}

async function expand(name = 'Praxis'): Promise<HTMLElement> {
  await userEvent.click(await button(`Rechte ändern: ${name}`))
  const group = screen.getByRole('group', { name: `Rechte von «${name}»` })
  await within(group).findByRole('table')
  return group
}

const box = (group: HTMLElement, name: string): HTMLInputElement =>
  within(group).getByRole('checkbox', { name })
const BERGER_READ = 'Lesen: Berger, Anna (K7QF-2M9X)'
const BERGER_WRITE = 'Schreiben: Berger, Anna (K7QF-2M9X)'
const KELLER_READ = 'Lesen: Keller, Urs (R3TB-8WHC)'

const setRights = vi.fn(async (id: string, rights: AiDossierRight[]) => ({
  ok: true as const,
  connection: saved(id, { rights })
}))

beforeEach(() => {
  vi.clearAllMocks()
  _resetSettingsWindowForTests()
  pruneAiRequestDrafts([])
  window.api = createMockApi({
    ai: {
      overview: vi.fn(async () => overview),
      setRights,
      rename: vi.fn(async (id: string, name: string) => ({
        ok: true as const,
        connection: saved(id, { name })
      }))
    },
    dossiers: { list: vi.fn().mockResolvedValue(dossiers) }
  })
})

describe('Verbindungen verwalten (#240)', () => {
  it('nennt zu jeder Verbindung die KI-Anwendung (AK 1)', async () => {
    show({ connections: [desktop, code] })
    const region = await screen.findByRole('region', { name: 'Verbindungen' })
    const [first, second] = within(region).getAllByRole('listitem')
    expect(first).toHaveTextContent('Praxis')
    expect(first).toHaveTextContent('Claude Desktop')
    expect(second).toHaveTextContent('Terminal')
    expect(second).toHaveTextContent('Claude Code')
    expect(window.api.dossiers.list).not.toHaveBeenCalled()
  })

  it('zeigt alle Hinweise vor dem ersten Kästchen (AK 4, 6)', async () => {
    show()
    const group = await expand()
    expect(await button('Rechte ändern: Praxis')).toHaveAttribute('aria-expanded', 'true')
    const first = within(group).getAllByRole('checkbox')[0]
    const hints = [
      /der Patientendossiers, die diese Verbindung lesen darf, gehen unverändert/,
      /auch die Fachliteratur lesen, die mit ihm oder einem seiner Einträge verknüpft ist/,
      /noch bevor Sie sie durchgesehen haben/,
      /Dabei kann Text unwiderruflich verloren gehen/,
      /kennzeichnet geänderte Einträge nicht/,
      /unter Ihrer Gesetzeslage/,
      /anderen Patientendossiers zuordnen/,
      /gelten nur für diese Verbindung/,
      /Änderungen gelten sofort/
    ]
    for (const hint of hints) {
      const element = within(group).getByText(hint)
      expect(element.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('speichert jeden Klick sofort und ohne Bestätigung (AK 3)', async () => {
    show()
    const group = await expand()

    await userEvent.click(box(group, BERGER_WRITE))
    expect(setRights).toHaveBeenLastCalledWith('c1', [{ dossierId: 'd1', right: 'write' }])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Patientendossiers: 1 lesbar, 1 schreibbar')).toBeInTheDocument()

    await userEvent.click(box(group, BERGER_READ))
    expect(setRights).toHaveBeenLastCalledWith('c1', [])

    await userEvent.click(box(group, 'Alle Patientendossiers lesen'))
    expect(setRights).toHaveBeenLastCalledWith('c1', [
      { dossierId: 'd1', right: 'read' },
      { dossierId: 'd2', right: 'read' }
    ])
    expect(box(group, KELLER_READ)).toBeChecked()
  })

  it('der zweite von zwei raschen Klicks trägt beide Änderungen', async () => {
    window.api.ai.setRights = vi.fn().mockReturnValue(new Promise(() => {}))
    show()
    const group = await expand()
    await userEvent.click(box(group, BERGER_READ))
    await userEvent.click(box(group, KELLER_READ))
    expect(window.api.ai.setRights).toHaveBeenLastCalledWith('c1', [
      { dossierId: 'd1', right: 'read' },
      { dossierId: 'd2', right: 'read' }
    ])
    expect(box(group, BERGER_READ)).toBeChecked()

    // Zuklappen verliert nichts
    await userEvent.click(await button('Rechte ändern: Praxis'))
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByText('Patientendossiers: 2 lesbar, 0 schreibbar')).toBeInTheDocument()
  })

  it('ein Klick zwischen Antwort und neuem Rendern baut auf dem Gespeicherten auf', async () => {
    let reply = (): void => {}
    window.api.ai.setRights = vi.fn().mockReturnValueOnce(
      new Promise((resolve) => {
        reply = () => resolve({ ok: true, connection: saved('c1', { rights: [] }) })
      })
    )
    vi.mocked(window.api.ai.setRights).mockReturnValue(new Promise(() => {}))
    show({ connections: [{ ...desktop, rights: [{ dossierId: 'd1', right: 'read' }] }] })
    const group = await expand()
    await userEvent.click(box(group, BERGER_READ)) // Recht entziehen

    // Ausserhalb von act: React rendert erst in einem späteren Task
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const before = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = false
    try {
      reply()
      for (let i = 0; i < 5; i++) await Promise.resolve()
      box(group, KELLER_READ).click()
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = before
    }

    expect(window.api.ai.setRights).toHaveBeenLastCalledWith('c1', [
      { dossierId: 'd2', right: 'read' }
    ])
  })

  it('zeigt nach einem Fehler den gespeicherten Stand und eine Meldung', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.api.ai.setRights = vi.fn().mockRejectedValue(new Error('x'))
    show()
    const group = await expand()
    await userEvent.click(box(group, BERGER_READ))
    expect(
      await screen.findByText(/Die Rechte konnten nicht gespeichert werden/)
    ).toBeInTheDocument()
    expect(box(group, BERGER_READ)).not.toBeChecked()
  })

  it('lässt die Rechte stehen, wenn die Patientendossiers nicht geladen werden', async () => {
    window.api.dossiers.list = vi.fn().mockRejectedValue(new Error('x'))
    show()
    await userEvent.click(await button('Rechte ändern: Praxis'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die bestehenden Rechte gelten weiter.'
    )
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('setzt das Formular einer offenen Anfrage auf den neuen Stand (PC 1)', async () => {
    const existing = { ...desktop, rights: [{ dossierId: 'd1', right: 'write' as const }] }
    show({
      connections: [existing],
      requests: [makeAiRequest({ existing, suggestedName: 'Praxis' })]
    })
    expect(await screen.findByText(/Claude Desktop fragt gerade an/)).toBeInTheDocument()
    const group = await expand()
    await userEvent.click(box(group, BERGER_READ))
    const form = screen.getByRole('table', { name: 'Rechte pro Patientendossier' })
    await waitFor(() => expect(box(form, BERGER_READ)).not.toBeChecked())
  })
})

describe('Menü «Weitere Aktionen»', () => {
  const trigger = (): Promise<HTMLElement> => button('Weitere Aktionen für Praxis')
  const item = (action: string): HTMLElement =>
    screen.getByRole('menuitem', { name: `${action}: Praxis` })

  it('führt mit den Pfeiltasten durch die Einträge und schliesst mit Escape', async () => {
    show()
    await userEvent.click(await trigger())
    expect(item('Umbenennen')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(item('Löschen')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(item('Umbenennen')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(await trigger()).toHaveFocus()
  })

  it('gibt nach dem Abbrechen des Löschens den Fokus an «…» zurück', async () => {
    show()
    await choose('Löschen')
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(await trigger()).toHaveFocus()
  })

  it('Escape schliesst im Einstellungsfenster nur das Menü', async () => {
    overview = makeAiOverview({ connections: [desktop] })
    renderWithProviders(<SettingsHost />)
    act(() => openSettings('ki'))
    await userEvent.click(await trigger())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Einstellungen' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('Verbindung umbenennen (#240 AK 2)', () => {
  const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'Verbindung umbenennen' })
  const field = (): HTMLInputElement => within(dialog()).getByRole('textbox')

  async function open(): Promise<void> {
    await choose('Umbenennen')
  }

  it('speichert mit Enter und gibt den Fokus zurück', async () => {
    show({ connections: [desktop, code] })
    await open()
    expect(field()).toHaveFocus()
    await userEvent.keyboard('Zweitpraxis{Enter}')

    expect(window.api.ai.rename).toHaveBeenCalledWith('c1', 'Zweitpraxis')
    expect(await screen.findByText('Name geändert in «Zweitpraxis».')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Weitere Aktionen für Zweitpraxis' })).toHaveFocus()
    )
  })

  it('bricht mit Escape ab', async () => {
    show()
    await open()
    await userEvent.keyboard('x{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.ai.rename).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Weitere Aktionen für Praxis' })).toHaveFocus()
  })

  it('meldet einen leeren und einen vergebenen Namen am Feld', async () => {
    window.api.ai.rename = vi.fn().mockResolvedValue({ ok: false, reason: 'name-taken' })
    show()
    await open()
    await userEvent.clear(field())
    await userEvent.keyboard('{Enter}')
    expect(within(dialog()).getByText('Geben Sie der Verbindung einen Namen.')).toBeInTheDocument()
    expect(field()).toHaveFocus()

    await userEvent.type(field(), 'Terminal{Enter}')
    expect(
      await within(dialog()).findByText(/trägt bereits den Namen «Terminal»/)
    ).toBeInTheDocument()
    expect(field()).toHaveValue('Terminal')
    expect(field()).toHaveFocus()
  })

  it('ruft bei unverändertem Namen nichts auf', async () => {
    show()
    await open()
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.ai.rename).not.toHaveBeenCalled()
  })

  it('behält die Eingabe, wenn das Speichern scheitert', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.api.ai.rename = vi.fn().mockRejectedValue(new Error('x'))
    show()
    await open()
    await userEvent.keyboard('Neu{Enter}')
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Der Name konnte nicht gespeichert werden.'
    )
    expect(field()).toHaveValue('Neu')
  })
})

describe('Verbindung löschen (#240 AK 5)', () => {
  const dialog = (): HTMLElement => screen.getByRole('dialog')
  const confirm = (): Promise<void> =>
    userEvent.click(within(dialog()).getByRole('button', { name: 'Verbindung löschen' }))

  it('löscht erst nach der Bestätigung', async () => {
    show()
    await choose('Löschen')
    expect(screen.getByRole('dialog', { name: 'Verbindung «Praxis» löschen?' })).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Abbrechen' }))
    expect(window.api.ai.deleteConnection).not.toHaveBeenCalled()
  })

  it('löscht einmal, führt den Fokus zur Überschrift und meldet die Anfrage nicht', async () => {
    window.api.ai.deleteConnection = vi.fn(async () => {
      overview = makeAiOverview()
      emitApiEvent(window.api, 'ai.onChanged') // ohne eigenes `act`: läuft schon im Klick
    })
    show({ requests: [makeAiRequest({ existing: desktop })] })
    await choose('Löschen')
    expect(dialog()).toHaveTextContent('Die offene Anfrage verfällt.')
    await confirm()

    expect(window.api.ai.deleteConnection).toHaveBeenCalledTimes(1)
    expect(window.api.ai.deleteConnection).toHaveBeenCalledWith('c1')
    expect(await screen.findByText('Verbindung «Praxis» gelöscht.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Verbindungen' })).toHaveFocus()
    expect(screen.queryByText(/ist nicht mehr offen/)).not.toBeInTheDocument()
  })

  it('meldet, wenn das Löschen scheitert', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.api.ai.deleteConnection = vi.fn().mockRejectedValue(new Error('x'))
    show()
    await choose('Löschen')
    await confirm()
    expect(await screen.findByText(/konnte nicht gelöscht werden/)).toBeInTheDocument()
  })

  const SET_UP = /bleibt in Claude Code eingerichtet/
  const REQUEST = /Die offene Anfrage verfällt/
  const DESKTOP = /gelten weiterhin die Rechte von Claude Desktop/

  it.each<[string, Partial<AiOverview>, RegExp[]]>([
    ['nur die Verbindung', { connections: [code] }, []],
    [
      'eingerichtet',
      { connections: [code], apps: [{ client: 'claude-code', state: 'set-up' }] },
      [SET_UP]
    ],
    [
      'andere Kopie',
      { connections: [code], apps: [{ client: 'claude-code', state: 'other-copy' }] },
      [SET_UP]
    ],
    [
      'Anfrage offen',
      { connections: [code], requests: [makeAiRequest({ client: 'claude-code' })] },
      [REQUEST]
    ],
    ['auch Claude Desktop verbunden', { connections: [desktop, code] }, [DESKTOP]]
  ])('nennt die Folgen: %s', async (_case, state, expected) => {
    show({ apps: [], ...state })
    await choose('Löschen', 'Terminal')
    expect(dialog()).toHaveTextContent(
      'Claude Code kann danach über diese Verbindung nicht mehr auf Patientendossiers zugreifen.'
    )
    for (const text of [SET_UP, REQUEST, DESKTOP]) {
      expect(text.test(dialog().textContent ?? '')).toBe(expected.includes(text))
    }
  })
})

describe('Zugriffsprotokoll (#266)', () => {
  it('lädt erst beim Aufklappen; die Löschbestätigung nennt es (AK 2)', async () => {
    show()
    const toggle = await button('Zugriffsprotokoll: Praxis')
    expect(window.api.ai.accessLog).not.toHaveBeenCalled()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByText('Noch kein Zugriff.')).toBeInTheDocument()
    expect(window.api.ai.accessLog).toHaveBeenCalledWith('c1', null)

    await choose('Löschen')
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Das Zugriffsprotokoll dieser Verbindung wird ebenfalls gelöscht.'
    )
  })
})
