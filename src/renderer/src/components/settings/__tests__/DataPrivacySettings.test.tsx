import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import DataPrivacySettings from '../DataPrivacySettings'
import { AI_DISCLOSURE, AI_DISCLOSURE_HEADING } from '../../../../../shared/ai/disclosure'
import { createMockApi } from '../../../test/mockApi'

beforeEach(() => {
  window.api = createMockApi()
})

const aboutInfo = (fileVaultActive: boolean | null, storageLiteratureBytes = 0): void => {
  window.api.system.aboutInfo = vi.fn().mockResolvedValue({
    version: '0.13.0',
    dataDir: '/Users/praxis/.therascript',
    fileVaultActive,
    storageModelsBytes: 6_400_000_000,
    storageSessionsBytes: 812_000_000,
    storageLiteratureBytes
  })
}

const openUninstall = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Entfernen …' }))
}

describe('DataPrivacySettings', () => {
  it('zeigt Datenverzeichnis und Speicherverbrauch und öffnet den Ordner', async () => {
    aboutInfo(true)
    render(<DataPrivacySettings />)
    expect(screen.getByText('Wird berechnet…')).toBeInTheDocument()

    expect(await screen.findByText('/Users/praxis/.therascript')).toBeInTheDocument()
    expect(
      screen.getByText('App + Modelle: 6.4 GB · Daten Ihrer Einträge: 812 MB')
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))
    expect(window.api.system.openInFinder).toHaveBeenCalledWith('/Users/praxis/.therascript')
  })

  it('nennt den Speicher der Fachliteratur, sobald sie welchen belegt (#278)', async () => {
    aboutInfo(true, 1_200_000_000)
    render(<DataPrivacySettings />)
    expect(
      await screen.findByText(
        'App + Modelle: 6.4 GB · Daten Ihrer Einträge: 812 MB · Fachliteratur: 1.2 GB'
      )
    ).toBeInTheDocument()
  })

  it('nennt vor dem vollständigen Entfernen auch die Fachliteratur (#278 PC 6)', () => {
    render(<DataPrivacySettings />)
    openUninstall()
    expect(screen.getByText('Fachliteratur (Originaldateien und Text)')).toBeInTheDocument()
  })

  it.each([
    [true, 'Aktiv'],
    [false, 'Nicht aktiv'],
    [null, 'Unbekannt']
  ])('zeigt den FileVault-Stand (%s → %s)', async (active, label) => {
    aboutInfo(active)
    render(<DataPrivacySettings />)
    expect(await screen.findByText(label)).toBeInTheDocument()
  })

  it('hat fünf geschlossene Abschnitte, von denen höchstens einer offen ist', () => {
    render(<DataPrivacySettings />)
    const titles = [
      'Internetverbindung',
      'Wie TheraScript Daten schützt',
      AI_DISCLOSURE_HEADING,
      'Kopieren',
      'Aufbewahren und Löschen'
    ]
    const buttons = titles.map((name) => screen.getByRole('button', { name }))
    const expanded = (): boolean[] =>
      buttons.map((button) => button.getAttribute('aria-expanded') === 'true')
    expect(expanded()).toEqual([false, false, false, false, false])
    expect(screen.getByText(/Mit dem Internet verbindet sich TheraScript nur/)).not.toBeVisible()

    fireEvent.click(buttons[0])
    expect(expanded()).toEqual([true, false, false, false, false])
    expect(screen.getByText(/Mit dem Internet verbindet sich TheraScript nur/)).toBeVisible()

    fireEvent.click(buttons[3])
    expect(expanded()).toEqual([false, false, false, true, false])
    expect(screen.getByText(/Mit dem Internet verbindet sich TheraScript nur/)).not.toBeVisible()

    fireEvent.click(buttons[3])
    expect(expanded()).toEqual([false, false, false, false, false])
  })

  it('verweist beim Versprechen auf die KI-Anwendung (#267)', () => {
    render(<DataPrivacySettings />)
    expect(screen.getByText(/übermittelt TheraScript nie von sich aus/)).toHaveTextContent(
      'an ihren Anbieter senden'
    )
  })

  it('nennt alle Aussagen zu KI-Anwendungen und Datenschutz (#267)', () => {
    render(<DataPrivacySettings />)
    for (const { heading, text } of AI_DISCLOSURE) {
      expect(screen.getByText(heading)).toBeInTheDocument()
      expect(screen.getByText(text)).toBeInTheDocument()
    }
  })

  it('says what copying puts on the clipboard in which view, and that it leaves the app (#203)', () => {
    render(<DataPrivacySettings />)
    expect(screen.getByText(/Kopiert wird immer die gewählte Ansicht/)).toHaveTextContent(
      'pseudonymisierte Angaben als Platzhalter wie [PERSON 1]'
    )
    expect(screen.getByText(/Kopiert wird immer die gewählte Ansicht/)).toHaveTextContent(
      'was die Pseudonymisierung nicht erfasst hat'
    )
    expect(screen.getByText(/Kopiert wird immer die gewählte Ansicht/)).toHaveTextContent(
      'Beide Ansichten enthalten die Rollen zugeordneter Sprecher, auch selbst eingegebene'
    )
    expect(screen.getByText(/«Als Datei kopieren» legt/)).toHaveTextContent(
      'nur Diagnosen und Medikation, dazu die Rollen zugeordneter Sprecher, auch selbst eingegebene'
    )
    expect(
      screen.getByText(/verlässt Therascript über die Zwischenablage Ihres Macs/)
    ).toBeInTheDocument()
  })

  it('sagt, dass Patientendossiers lokal bleiben, bis man sie löscht oder TheraScript entfernt (#204 AK 19)', () => {
    render(<DataPrivacySettings />)
    expect(
      screen.getByText(/Patientendossiers mit Stammdaten, Diagnosen, Medikation, Notiz/)
    ).toHaveTextContent(
      'der Zuordnung der Sprecher sowie Personen mit ihrer Rolle bleiben lokal gespeichert, bis Sie sie löschen oder TheraScript vollständig entfernen'
    )
  })

  it('nennt die Patientendossiers vor dem vollständigen Entfernen (#204 AK 18)', () => {
    render(<DataPrivacySettings />)
    openUninstall()
    expect(
      screen.getByText(
        'Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notiz in den Stammdaten, Zuordnung der Sprecher sowie Personen mit ihrer Rolle)'
      )
    ).toBeInTheDocument()
  })

  it('nennt vor dem vollständigen Entfernen auch Suchindex und letzte Suchanfragen (#209 PC 3)', () => {
    render(<DataPrivacySettings />)
    openUninstall()
    expect(screen.getByText('Suchindex und letzte Suchanfragen')).toBeInTheDocument()
  })

  it('nennt vor dem vollständigen Entfernen auch die KI-Verbindungen (#260 PC 7)', () => {
    render(<DataPrivacySettings />)
    openUninstall()
    expect(
      screen.getByText(
        'Alle Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen'
      )
    ).toBeInTheDocument()
  })

  it('entfernt erst nach der Bestätigung', () => {
    render(<DataPrivacySettings />)
    openUninstall()
    expect(window.api.system.uninstall).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
    expect(window.api.system.uninstall).toHaveBeenCalledTimes(1)
  })
})
