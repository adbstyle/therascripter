import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import AboutPage from '../AboutPage'

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      system: { aboutInfo: vi.fn().mockResolvedValue(null) },
      appUpdate: {
        getStatus: vi.fn().mockResolvedValue(null),
        onStatus: vi.fn().mockReturnValue(() => {})
      }
    }
  })
})

describe('AboutPage', () => {
  it('lists software and models with their license in Acknowledgments', () => {
    render(<AboutPage />)

    expect(screen.getByText('whisper.cpp')).toBeInTheDocument()
    expect(screen.getByText('Gemma 4 E2B')).toBeInTheDocument()
    for (const google of screen.getAllByText(/© Google LLC/)) {
      expect(google).toHaveTextContent('Apache License 2.0')
    }
    expect(screen.getByText('EmbeddingGemma 2')).toBeInTheDocument()
    expect(screen.queryByText('Modelle von Drittanbietern')).not.toBeInTheDocument()
  })

  it('renders a license text only after its entry is opened', () => {
    render(<AboutPage />)
    expect(screen.queryByText(/The ggml authors/)).not.toBeInTheDocument()

    const details = screen.getByText('llama.cpp').closest('details')!
    details.open = true
    fireEvent(details, new Event('toggle'))

    expect(screen.getByText(/The ggml authors/)).toBeInTheDocument()
  })

  it('sagt, was eine verbundene KI-Anwendung lesen kann (#261)', () => {
    render(<AboutPage />)
    expect(screen.getByText(/übermittelt TheraScript nie von sich aus/)).toHaveTextContent(
      'kann sie aus den Patientendossiers, die Sie freigeben, Zusammenfassungen und Transkripte pseudonymisiert lesen'
    )
  })

  it('sagt, was eine KI-Anwendung mit Recht zum Schreiben ändern kann (#264)', () => {
    render(<AboutPage />)
    expect(screen.getByText(/übermittelt TheraScript nie von sich aus/)).toHaveTextContent(
      'auch ändern, Titel neu setzen sowie Sitzungen und PDF-Dokumente anderen Patientendossiers zuordnen, Zuordnungen lösen und KI-Notizen ablegen.'
    )
  })

  it('says what copying puts on the clipboard in which view, and that it leaves the app (#203)', () => {
    render(<AboutPage />)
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
    render(<AboutPage />)
    expect(
      screen.getByText(/Patientendossiers mit Stammdaten, Diagnosen, Medikation, Notiz/)
    ).toHaveTextContent(
      'der Zuordnung der Sprecher sowie Personen mit ihrer Rolle bleiben lokal gespeichert, bis Sie sie löschen oder TheraScript vollständig entfernen'
    )
  })

  it('nennt die Patientendossiers vor dem vollständigen Entfernen (#204 AK 18)', () => {
    render(<AboutPage />)
    fireEvent.click(screen.getByRole('button', { name: 'TheraScript vollständig entfernen' }))
    expect(
      screen.getByText(
        'Alle Patientendossiers (Stammdaten, Diagnosen, Medikation, Notizen, Zuordnung der Sprecher sowie Personen mit ihrer Rolle)'
      )
    ).toBeInTheDocument()
  })

  it('nennt vor dem vollständigen Entfernen auch Suchindex und letzte Suchanfragen (#209 PC 3)', () => {
    render(<AboutPage />)
    fireEvent.click(screen.getByRole('button', { name: 'TheraScript vollständig entfernen' }))
    expect(screen.getByText('Suchindex und letzte Suchanfragen')).toBeInTheDocument()
  })

  it('nennt vor dem vollständigen Entfernen auch die KI-Verbindungen (#260 PC 7)', () => {
    render(<AboutPage />)
    fireEvent.click(screen.getByRole('button', { name: 'TheraScript vollständig entfernen' }))
    expect(
      screen.getByText(
        'KI-Notizen, KI-Verbindungen mit Zugriffsprotokoll und die Einrichtung in KI-Anwendungen'
      )
    ).toBeInTheDocument()
  })
})
