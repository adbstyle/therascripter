import { render, screen } from '@testing-library/react'
import ModelCard from '../ModelCard'
import type { ModelCatalogEntry } from '../../../../../shared/validation/model-catalog-schemas'

const noop = (): void => {}

function cohere(over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return {
    id: 'cohere-transcribe-2',
    label: 'Cohere Transcribe 2',
    sizeBytes: 1_517_371_360,
    group: 'asr',
    isRequired: true,
    isInstalled: false,
    isActive: false,
    backgroundDownload: true,
    ...over
  }
}

function renderCard(model: ModelCatalogEntry): void {
  render(
    <ModelCard
      model={model}
      downloading={false}
      anyBusy={false}
      onDownload={noop}
      onCancelDownload={noop}
      onDelete={noop}
      onActivate={noop}
    />
  )
}

describe('ModelCard — Modell, das die App im Hintergrund nachlädt', () => {
  it('kein Download-Knopf, stattdessen Zustand mit Fortschritt', () => {
    renderCard(cohere({ backgroundState: { status: 'downloading', progress: 42 } }))
    expect(screen.queryByRole('button', { name: 'Herunterladen' })).toBeNull()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42')
    expect(screen.getByText(/im Hintergrund \(42 %\)/)).toBeInTheDocument()
    expect(screen.getByText('Wird geladen')).toBeInTheDocument()
  })

  it('nennt den Wartegrund', () => {
    renderCard(cohere({ backgroundState: { status: 'waiting', reason: 'setup' } }))
    expect(screen.getByText(/sobald die Ersteinrichtung abgeschlossen ist/)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByText('Wird geladen')).toBeNull()
    expect(screen.getByText('Noch nicht geladen')).toBeInTheDocument()
  })

  it('Speicherplatz-Fehler ohne die Grösse des Suchmodells', () => {
    renderCard(cohere({ backgroundState: { status: 'failed', reason: 'disk-space' } }))
    expect(screen.getByText(/nicht genügend Speicherplatz frei\. Therascript/)).toBeInTheDocument()
    expect(screen.queryByText(/Suchmodell/)).toBeNull()
    expect(screen.queryByText('Wird geladen')).toBeNull()
  })

  it('installiert und nicht aktiv: aktivierbar, aber als Pflichtmodell nicht löschbar', () => {
    renderCard(cohere({ isInstalled: true }))
    expect(screen.getByRole('button', { name: 'Aktivieren' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Löschen' })).toBeNull()
    expect(screen.queryByText(/im Hintergrund/)).toBeNull()
  })

  it('ein optionales Whisper bleibt löschbar, solange es nicht aktiv ist', () => {
    renderCard(
      cohere({
        id: 'whisper-large-v3-turbo',
        label: 'Whisper',
        isRequired: false,
        backgroundDownload: undefined,
        isInstalled: true
      })
    )
    expect(screen.getByRole('button', { name: 'Löschen' })).toBeInTheDocument()
  })
})
