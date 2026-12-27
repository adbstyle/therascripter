import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AiSettings from '../AiSettings'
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
import type { AiOverview } from '../../../../../shared/types/AiConnection'

const dossiers = [
  makeDossierListItem({
    id: 'd1',
    lastName: 'Berger',
    firstName: 'Anna',
    publicId: 'K7QF-2M9X'
  }),
  makeDossierListItem({ id: 'd2', lastName: 'Keller', firstName: 'Urs', publicId: 'R3TB-8WHC' })
]

let overview: AiOverview

function show(overrides: Partial<AiOverview> = {}): void {
  overview = makeAiOverview({ requests: [makeAiRequest()], ...overrides })
  renderWithProviders(<AiSettings />)
}

const changed = async (next: AiOverview): Promise<void> => {
  overview = next
  await act(async () => emitApiEvent(window.api, 'ai.onChanged'))
}

/** Aus einem Mock heraus: ohne eigenes `act`, der Klick läuft schon in einem. */
const changedDuringCall = (next: AiOverview): void => {
  overview = next
  emitApiEvent(window.api, 'ai.onChanged')
}

const box = (name: string): HTMLInputElement => screen.getByRole('checkbox', { name })
const read = (dossier: 'berger' | 'keller'): HTMLInputElement =>
  box(dossier === 'berger' ? 'Lesen: Berger, Anna (K7QF-2M9X)' : 'Lesen: Keller, Urs (R3TB-8WHC)')
const write = (dossier: 'berger' | 'keller'): HTMLInputElement =>
  box(
    dossier === 'berger'
      ? 'Schreiben: Berger, Anna (K7QF-2M9X)'
      : 'Schreiben: Keller, Urs (R3TB-8WHC)'
  )
const nameField = (): HTMLElement =>
  screen.getByRole('textbox', { name: 'Name für die Verbindung' })
const accept = (): HTMLElement => screen.getByRole('button', { name: 'Annehmen: Claude Desktop' })

/** Wartet, bis die Patientendossiers in der Tabelle stehen. */
const ready = async (): Promise<void> => {
  await screen.findByRole('table', { name: 'Rechte pro Patientendossier' })
}

beforeEach(() => {
  pruneAiRequestDrafts([])
  window.api = createMockApi({
    ai: { overview: vi.fn(async () => overview) },
    dossiers: { list: vi.fn().mockResolvedValue(dossiers) }
  })
})

describe('Anfrage einer KI-Anwendung', () => {
  it('nennt die KI-Anwendung und dass noch keine Verbindung besteht (AK 2)', async () => {
    show()
    const heading = await screen.findByRole('heading', {
      name: 'Claude Desktop möchte sich mit Therascript verbinden'
    })
    expect(
      screen.getByText('Für Claude Desktop besteht noch keine Verbindung.')
    ).toBeInTheDocument()
    await waitFor(() => expect(heading).toHaveFocus()) // Fokus folgt in einem Effekt nach dem Rendern
    expect(nameField()).toHaveValue('Claude Desktop')
    await ready()
    for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).not.toBeChecked()
  })

  it('nennt vor «Annehmen», dass verknüpfte Fachliteratur unverändert mitgeht (#284)', async () => {
    show()
    await ready()
    const notice = screen.getByText(/auch die Fachliteratur lesen, die mit ihm oder einem/)
    expect(notice).toHaveTextContent('ohne Pseudonymisierung und ohne Sperrliste')
    expect(notice.compareDocumentPosition(accept())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('nennt die bestehende Verbindung und übernimmt Name und Rechte (AK 2, PC 2)', async () => {
    const existing = makeAiConnection({
      name: 'Praxis',
      rights: [{ dossierId: 'd2', right: 'write' }]
    })
    show({
      connections: [existing],
      requests: [makeAiRequest({ existing, suggestedName: 'Praxis' })]
    })
    expect(await screen.findByText(/besteht bereits die Verbindung «Praxis»/)).toBeInTheDocument()
    await ready()
    expect(nameField()).toHaveValue('Praxis')
    expect(read('keller')).toBeChecked()
    expect(write('keller')).toBeChecked()
    expect(read('berger')).not.toBeChecked()
  })

  it('koppelt Lesen und Schreiben je Patientendossier (AK 3)', async () => {
    show()
    await ready()

    await userEvent.click(write('berger'))
    expect(read('berger')).toBeChecked()
    expect(write('berger')).toBeChecked()

    await userEvent.click(write('berger'))
    expect(read('berger')).toBeChecked()

    await userEvent.click(write('berger'))
    await userEvent.click(read('berger'))
    expect(read('berger')).not.toBeChecked()
    expect(write('berger')).not.toBeChecked()
  })

  it('setzt mit «Alle» jedes Patientendossier und zeigt den Teilzustand (AK 3)', async () => {
    show()
    await ready()
    const allRead = box('Alle Patientendossiers lesen')
    const allWrite = box('Alle Patientendossiers schreiben')

    await userEvent.click(write('keller'))
    expect(allRead.indeterminate).toBe(true)
    expect(allWrite.indeterminate).toBe(true)

    await userEvent.click(allRead)
    expect(allRead).toBeChecked()
    expect(allRead.indeterminate).toBe(false)
    expect(write('keller')).toBeChecked()
    expect(write('berger')).not.toBeChecked()

    await userEvent.click(allWrite)
    expect(write('berger')).toBeChecked()

    // Schreiben für alle abwählen lässt das Lesen stehen
    await userEvent.click(allWrite)
    expect(write('keller')).not.toBeChecked()
    expect(read('keller')).toBeChecked()

    await userEvent.click(allRead)
    expect(read('berger')).not.toBeChecked()
    expect(read('keller')).not.toBeChecked()
  })

  it('zeigt alle Hinweise vor den Knöpfen (AK 4, 9, 11, 13)', async () => {
    show()
    await ready()
    const hints = [
      /Diagnosen und Medikation der gewählten Patientendossiers gehen unverändert an Claude Desktop/,
      /selbst benannten Sprecherrollen nicht erkannt/,
      /gibt Therascript nicht heraus/,
      /kennzeichnet geänderte Einträge nicht/,
      /unter Ihrer Gesetzeslage/,
      /an seinen Anbieter senden, auch ins Ausland/,
      /Neue Einträge dieser Patientendossiers kann Claude Desktop sofort lesen, noch bevor Sie sie durchgesehen haben/,
      /Dabei kann Text unwiderruflich verloren gehen/,
      /anderen Patientendossiers zuordnen, auch solchen, die andere Verbindungen lesen dürfen/,
      /und Zuordnungen lösen/,
      /gelten nur für diese Verbindung/,
      /auch für Sessions in der Cloud, die mit Ihrem Mac verbunden sind/,
      /Ein Programm, das Dateien auf Ihrem Mac lesen darf, kann alle Daten von Therascript im Klartext lesen/
    ]
    for (const hint of hints) {
      const element = screen.getByText(hint)
      expect(element.compareDocumentPosition(accept()) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    }
  })

  it('nimmt mit Name und Rechten an (PC 1)', async () => {
    show()
    await ready()
    await userEvent.clear(nameField())
    await userEvent.type(nameField(), 'Praxis')
    await userEvent.click(write('berger'))
    await userEvent.click(read('keller'))
    await userEvent.click(accept())

    expect(window.api.ai.accept).toHaveBeenCalledWith('r1', 'Praxis', [
      { dossierId: 'd1', right: 'write' },
      { dossierId: 'd2', right: 'read' }
    ])
    expect(await screen.findByText(/Verbindung «.*» gespeichert/)).toBeInTheDocument()
  })

  it('nimmt nicht ohne Namen an (AK 5)', async () => {
    show()
    await ready()
    await userEvent.clear(nameField())
    await userEvent.type(nameField(), '   ')
    await userEvent.click(accept())

    expect(screen.getByText('Geben Sie der Verbindung einen Namen.')).toBeInTheDocument()
    expect(nameField()).toHaveAttribute('aria-invalid', 'true')
    expect(nameField()).toHaveFocus()
    expect(window.api.ai.accept).not.toHaveBeenCalled()
  })

  it('meldet einen vergebenen Namen am Feld und behält die Eingaben (AK 5)', async () => {
    window.api.ai.accept = vi.fn().mockResolvedValue({ ok: false, reason: 'name-taken' })
    show()
    await ready()
    await userEvent.click(read('berger'))
    await userEvent.click(accept())

    expect(
      await screen.findByText(/Eine andere Verbindung trägt bereits den Namen «Claude Desktop»/)
    ).toBeInTheDocument()
    expect(nameField()).toHaveFocus()
    expect(read('berger')).toBeChecked()
  })

  it('zählt einen Doppelklick auf «Annehmen» einmal', async () => {
    window.api.ai.accept = vi.fn().mockReturnValue(new Promise(() => {}))
    show()
    await ready()
    await userEvent.dblClick(accept())
    expect(window.api.ai.accept).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Ablehnen: Claude Desktop' }))
    expect(window.api.ai.decline).not.toHaveBeenCalled()
  })

  it('behält die Eingaben, wenn die Übersicht neu geladen wird', async () => {
    show()
    await ready()
    await userEvent.clear(nameField())
    await userEvent.type(nameField(), 'Praxis')
    await userEvent.click(write('keller'))

    await changed(
      makeAiOverview({ requests: [makeAiRequest({ suggestedName: 'Claude Desktop 2' })] })
    )

    expect(nameField()).toHaveValue('Praxis')
    expect(write('keller')).toBeChecked()
  })

  it('behält die Eingaben, wenn die Seite verlassen und wieder geöffnet wird', async () => {
    overview = makeAiOverview({ requests: [makeAiRequest()] })
    const first = renderWithProviders(<AiSettings />)
    await ready()
    await userEvent.clear(nameField())
    await userEvent.type(nameField(), 'Praxis')
    await userEvent.click(write('keller'))
    first.unmount()

    renderWithProviders(<AiSettings />)
    await ready()
    expect(nameField()).toHaveValue('Praxis')
    expect(write('keller')).toBeChecked()
    expect(read('berger')).not.toBeChecked()
  })

  it('beginnt neu mit dem gespeicherten Stand, wenn sich die Verbindung ändert (#240)', async () => {
    const existing = makeAiConnection({
      name: 'Praxis',
      rights: [{ dossierId: 'd2', right: 'write' }]
    })
    const state = (connection: typeof existing): AiOverview =>
      makeAiOverview({
        connections: [connection],
        requests: [makeAiRequest({ existing: connection, suggestedName: connection.name })]
      })
    overview = state(existing)
    const first = renderWithProviders(<AiSettings />)
    await ready()
    await userEvent.click(read('berger'))
    await changed(state(existing))
    expect(read('berger')).toBeChecked()
    first.unmount()

    overview = state({ ...existing, rights: [], updatedAt: '2030-01-01T00:00:00.000Z' })
    renderWithProviders(<AiSettings />)
    await ready()
    expect(read('berger')).not.toBeChecked()
    expect(read('keller')).not.toBeChecked()

    await userEvent.click(read('berger'))
    await changed(state({ ...existing, name: 'Neu', updatedAt: '2030-02-01T00:00:00.000Z' }))
    await ready()
    expect(nameField()).toHaveValue('Neu')
    expect(read('berger')).not.toBeChecked()
    expect(write('keller')).toBeChecked()
  })

  it('macht auf eine weitere Anfrage aufmerksam, ohne den Fokus zu verschieben', async () => {
    show()
    await ready()
    await userEvent.click(nameField())
    await changed(
      makeAiOverview({
        requests: [
          makeAiRequest(),
          makeAiRequest({ id: 'r2', client: 'claude-code', suggestedName: 'Claude Code' })
        ]
      })
    )

    expect(screen.getByText(/Claude Code fragt ebenfalls an/)).toBeInTheDocument()
    expect(screen.getByText('2 Anfragen offen:')).toBeInTheDocument()
    expect(screen.getAllByRole('textbox')[0]).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Zur Anfrage von Claude Code' }))
    expect(
      screen.getByRole('heading', { name: 'Claude Code möchte sich mit Therascript verbinden' })
    ).toHaveFocus()
  })

  it('lehnt ab und führt den Fokus weiter (AK 6)', async () => {
    window.api.ai.decline = vi.fn(async () => changedDuringCall(makeAiOverview()))
    show()
    await ready()
    await userEvent.click(screen.getByRole('button', { name: 'Ablehnen: Claude Desktop' }))

    expect(window.api.ai.decline).toHaveBeenCalledWith('r1')
    expect(await screen.findByText('Anfrage abgelehnt.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Verbindungen' })).toHaveFocus())
    expect(screen.queryByText(/ist nicht mehr offen/)).not.toBeInTheDocument()
  })

  it('meldet eine verschwundene Anfrage', async () => {
    show()
    await ready()
    await changed(makeAiOverview())
    expect(
      await screen.findByText('Die Anfrage von Claude Desktop ist nicht mehr offen.')
    ).toBeInTheDocument()
  })

  it('meldet «request-gone» beim Annehmen als Hinweis, einmal', async () => {
    window.api.ai.accept = vi.fn(async () => {
      changedDuringCall(makeAiOverview())
      return { ok: false as const, reason: 'request-gone' as const }
    })
    show()
    await ready()
    await userEvent.click(accept())
    await waitFor(() =>
      expect(
        screen.getAllByText('Die Anfrage von Claude Desktop ist nicht mehr offen.')
      ).toHaveLength(1)
    )
  })

  it('behält die Anfrage, wenn das Annehmen scheitert', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    window.api.ai.accept = vi.fn().mockRejectedValue(new Error('x'))
    show()
    await ready()
    await userEvent.click(accept())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Anfrage konnte nicht angenommen werden.'
    )
    expect(accept()).not.toHaveAttribute('aria-disabled')
  })

  it('sperrt «Annehmen», wenn die Patientendossiers nicht geladen werden können', async () => {
    window.api.dossiers.list = vi.fn().mockRejectedValue(new Error('x'))
    show()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Patientendossiers konnten nicht geladen werden.'
    )
    expect(accept()).toBeDisabled()

    window.api.dossiers.list = vi.fn().mockResolvedValue(dossiers)
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await ready()
    expect(accept()).toBeEnabled()
  })

  it('lässt ohne Patientendossiers eine Verbindung ohne Rechte zu', async () => {
    window.api.dossiers.list = vi.fn().mockResolvedValue([])
    show()
    expect(await screen.findByText(/Noch keine Patientendossiers/)).toBeInTheDocument()
    await userEvent.click(accept())
    expect(window.api.ai.accept).toHaveBeenCalledWith('r1', 'Claude Desktop', [])
  })

  it('unterscheidet gleichnamige Patientendossiers am Geburtsdatum', async () => {
    window.api.dossiers.list = vi
      .fn()
      .mockResolvedValue([
        dossiers[0],
        makeDossierListItem({ ...dossiers[0], id: 'd3', publicId: 'N5VD-4PJA' })
      ])
    show()
    await ready()
    expect(screen.getAllByText('03.02.1978')).toHaveLength(2)
    expect(box('Lesen: Berger, Anna (N5VD-4PJA)')).toBeInTheDocument()
  })

  it('zeigt die offene Anfrage zuoberst', async () => {
    show({ connections: [makeAiConnection({ client: 'claude-code', name: 'Terminal' })] })
    await ready()
    const headings = screen.getAllByRole('heading', { level: 3 })
    expect(headings.map((h) => h.textContent)).toEqual([
      'Claude Desktop möchte sich mit Therascript verbinden',
      'Verbindungen',
      'So verbinden Sie eine KI-Anwendung',
      'Was die KI-Anwendung lesen und ändern kann'
    ])
    const connections = screen.getByRole('region', { name: 'Verbindungen' })
    expect(within(connections).getByText('Terminal')).toBeInTheDocument()
  })
})
