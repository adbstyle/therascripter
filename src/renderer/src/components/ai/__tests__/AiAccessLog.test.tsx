import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import tools from '../../../../../shared/ai/tools.json'
import { AiAccessLog } from '../AiAccessLog'
import { AI_ACCESS_KINDS } from '../aiTexts'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../../test/mockApi'
import { makeDossierRef } from '../../../test/dossierFixtures'
import { _resetDossierNamesForTests } from '../../../stores/dossierNames'
import { _resetViewModeStoreForTests } from '../../../viewMode/viewModeStore'
import { FULL_TIMESTAMP_FORMAT, TIMESTAMP_SECONDS_FORMAT } from '../../../utils/sessionDates'
import type { AiAccess, AiAccessPage } from '../../../../../shared/types/AiAccess'

const AT = '2026-11-02T13:04:05.000Z'

const access = (overrides: Partial<AiAccess> = {}): AiAccess => ({
  id: 1,
  at: AT,
  tool: 'eintrag_lesen',
  changed: false,
  objects: {},
  ...overrides
})

const page = (overrides: Partial<AiAccessPage> = {}): AiAccessPage => ({
  accesses: [],
  hasOlder: false,
  entries: [],
  dossiers: [],
  notes: [],
  works: [],
  ...overrides
})

const entry = {
  id: 's1',
  type: 'audio' as const,
  title: 'Gespräch mit [PERSON 1]',
  titlePlain: 'Gespräch mit Klarname',
  day: '2026-11-01'
}

const accessLog = vi.fn<(id: string, before: number | null) => Promise<AiAccessPage>>()

function show(viewMode: 'pseudonymized' | 'plain' = 'pseudonymized'): void {
  window.api = createMockApi({
    ai: { accessLog },
    viewMode: { initial: viewMode }
  })
  _resetViewModeStoreForTests()
  renderWithProviders(<AiAccessLog connectionId="c1" name="Praxis" />)
}

beforeEach(() => {
  accessLog.mockReset().mockResolvedValue(page())
  _resetDossierNamesForTests()
})

describe('AiAccessLog (#266)', () => {
  it('jedes Werkzeug hat eine Art', () => {
    expect(Object.keys(AI_ACCESS_KINDS).sort()).toEqual(tools.tools.map((t) => t.name).sort())
  })

  it('nennt Zeitpunkt, Art und Objekte; Titel nur in der gewählten Ansicht', async () => {
    accessLog.mockResolvedValue(
      page({
        accesses: [
          access({
            objects: { entries: ['s1'], dossiers: ['K7QF-2M9X'], notes: ['n1'] }
          })
        ],
        entries: [entry],
        dossiers: [makeDossierRef({ publicId: 'K7QF-2M9X', lastName: 'Berger' })],
        notes: [{ id: 'n1', createdAt: AT }]
      })
    )
    show()
    expect(
      await screen.findByText('Sitzung vom 01.11.2026: Gespräch mit [PERSON 1]')
    ).toBeInTheDocument()
    expect(screen.getByText(TIMESTAMP_SECONDS_FORMAT.format(new Date(AT)))).toBeInTheDocument()
    expect(screen.getByText('Eintrag lesen')).toBeInTheDocument()
    expect(screen.getByText('Angaben erhalten zu:')).toBeInTheDocument()
    expect(screen.getByText(/^Berger, /)).toBeInTheDocument()
    expect(
      screen.getByText(`Notiz vom ${FULL_TIMESTAMP_FORMAT.format(new Date(AT))}`)
    ).toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('Klarname')
  })

  it('Klartext-Ansicht zeigt den Klartext-Titel', async () => {
    accessLog.mockResolvedValue(
      page({ accesses: [access({ objects: { entries: ['s1'] } })], entries: [entry] })
    )
    show('plain')
    expect(await screen.findByText(/Gespräch mit Klarname/)).toBeInTheDocument()
  })

  it('Wirkung, Gelöschtes, unbekannte Art und leerer Zugriff', async () => {
    accessLog.mockResolvedValue(
      page({
        accesses: [
          access({ id: 4, tool: 'eintrag_aendern', changed: true, objects: { entries: ['x'] } }),
          access({
            id: 3,
            tool: 'eintrag_zuordnen',
            objects: { dossiers: ['AAAA-BBBB'], notes: ['y'] }
          }),
          access({ id: 2, tool: 'neu_ab_morgen' }),
          access({ id: 1, tool: 'constructor' })
        ]
      })
    )
    show()
    expect(await screen.findByText('Geändert:')).toBeInTheDocument()
    expect(screen.getByText('Nichts geändert. Angaben erhalten zu:')).toBeInTheDocument()
    expect(screen.getByText('Gelöschter Eintrag')).toBeInTheDocument()
    expect(screen.getByText('Gelöschte Notiz')).toBeInTheDocument()
    expect(screen.getByText('Gelöschtes Patientendossier (AAAA-BBBB)')).toBeInTheDocument()
    expect(screen.getAllByText('Anderer Zugriff')).toHaveLength(2)
    expect(screen.getAllByText('Keine Inhalte erhalten oder geändert.')).toHaveLength(2)
  })

  it('Fachliteratur: Text oder nur Angaben, entfernte Werke ohne Titel (#284)', async () => {
    accessLog.mockResolvedValue(
      page({
        accesses: [
          access({ tool: 'literatur_lesen', objects: { works: ['w1'] } }),
          access({ id: 2, tool: 'literatur_auflisten', objects: { workInfos: ['w2', 'weg'] } })
        ],
        works: [
          { id: 'w1', title: 'Ein Buch', author: 'Muster', year: 2011 },
          { id: 'w2', title: 'Ein Artikel', author: '', year: null }
        ]
      })
    )
    show()
    expect(await screen.findByText('Inhalt aus: «Ein Buch» (Muster, 2011)')).toBeInTheDocument()
    expect(
      screen.getByText('Nur Titel, Autor, Jahr und Zustand: «Ein Artikel»')
    ).toBeInTheDocument()
    expect(
      screen.getByText('Nur Titel, Autor, Jahr und Zustand: Entferntes Werk')
    ).toBeInTheDocument()
  })

  it('mehr als fünf Objekte: erst die Anzahl, die Liste beim Öffnen', async () => {
    accessLog.mockResolvedValue(
      page({
        accesses: [
          access({
            objects: { entries: ['1', '2', '3', '4'], dossiers: ['AAAA-BBBB', 'CCCC-DDDD'] }
          })
        ]
      })
    )
    show()
    const button = await screen.findByRole('button', {
      name: '4 Einträge, 2 Patientendossiers'
    })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Gelöschter Eintrag')).not.toBeInTheDocument()
    await userEvent.click(button)
    expect(screen.getAllByText('Gelöschter Eintrag')).toHaveLength(4)
  })

  it('blättert, sperrt während des Ladens und setzt den Fokus auf die Überschrift', async () => {
    let answer: (value: AiAccessPage) => void = () => {}
    accessLog.mockResolvedValueOnce(page({ accesses: [access({ id: 9 })], hasOlder: true }))
    accessLog.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    show()
    const older = await screen.findByRole('button', { name: 'Ältere Zugriffe' })
    await userEvent.click(older)
    expect(accessLog).toHaveBeenLastCalledWith('c1', 9)
    expect(screen.getByRole('heading')).toHaveFocus()
    expect(older).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(older)
    await userEvent.click(screen.getByRole('button', { name: 'Neuere Zugriffe' }))
    expect(accessLog).toHaveBeenCalledTimes(2)

    accessLog.mockResolvedValue(page({ accesses: [access({ id: 9 })], hasOlder: true }))
    await act(async () => answer(page({ accesses: [access({ id: 3 })] })))
    await userEvent.click(screen.getByRole('button', { name: 'Neuere Zugriffe' }))
    expect(accessLog).toHaveBeenLastCalledWith('c1', null)
  })

  it('lädt bei geänderten Sitzungen, Dossiers und bei Fensterfokus nach', async () => {
    show()
    await screen.findByText('Noch kein Zugriff.')
    await act(async () => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    await act(async () => emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] }))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(accessLog).toHaveBeenCalledTimes(4)
  })

  it('ein Ladefehler zeigt keine alten Namen mehr', async () => {
    accessLog.mockResolvedValueOnce(
      page({ accesses: [access({ objects: { entries: ['s1'] } })], entries: [entry] })
    )
    show()
    await screen.findByText(/Gespräch mit/)
    accessLog.mockRejectedValueOnce(new Error('kaputt'))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Das Zugriffsprotokoll konnte nicht geladen werden.'
    )
    expect(screen.queryByText(/Gespräch mit/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByText('Noch kein Zugriff.')).toBeInTheDocument()
  })
})
