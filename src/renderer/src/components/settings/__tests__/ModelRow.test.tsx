import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import ModelRow from '../ModelRow'
import type { ModelCatalogEntry } from '../../../../../shared/validation/model-catalog-schemas'

function cohere(over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return {
    id: 'cohere-transcribe-2',
    label: 'Cohere',
    sizeBytes: 1_517_371_360,
    group: 'asr',
    languages: ['de'],
    isRequired: true,
    isInstalled: false,
    isActive: false,
    backgroundDownload: true,
    ...over
  }
}

function show(
  model: ModelCatalogEntry,
  props: Partial<ComponentProps<typeof ModelRow>> = {}
): void {
  render(<ModelRow model={model} {...props} />)
}

const toggle = (): HTMLElement => screen.getByRole('switch', { name: 'Cohere verwenden' })
const whisper = (over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry =>
  cohere({ isRequired: false, backgroundDownload: undefined, ...over })

describe('ModelRow — Modell, das die App im Hintergrund nachlädt', () => {
  it('kein Download-Knopf, stattdessen Zustand mit Fortschritt', () => {
    show(cohere({ backgroundState: { status: 'downloading', progress: 42 } }))
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42')
    expect(screen.getByText(/im Hintergrund \(42 %\)/)).toBeInTheDocument()
    expect(screen.getByText('Wird geladen')).toBeInTheDocument()
  })

  it('nennt den Wartegrund', () => {
    show(cohere({ backgroundState: { status: 'waiting', reason: 'setup' } }))
    expect(screen.getByText(/sobald die Ersteinrichtung abgeschlossen ist/)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByText('Wird geladen')).toBeNull()
    expect(screen.getByText('Noch nicht geladen')).toBeInTheDocument()
  })

  it('Speicherplatz-Fehler ohne die Grösse des Suchmodells', () => {
    show(cohere({ backgroundState: { status: 'failed', reason: 'disk-space' } }))
    expect(screen.getByText(/nicht genügend Speicherplatz frei\. Therascript/)).toBeInTheDocument()
    expect(screen.queryByText(/Suchmodell/)).toBeNull()
  })

  it('nach gescheitertem Download in Warnfarbe', () => {
    show(cohere({ backgroundState: { status: 'failed', reason: 'disk-space' } }))
    expect(screen.getByText('Noch nicht geladen')).toHaveClass('text-warning-text')
  })

  it('aktiv, aber fehlend: Warnzusatz und weiterhin kein Download-Knopf', () => {
    show(cohere({ isActive: true }))
    expect(screen.getByText('Aktiv, aber fehlt — wird repariert')).toHaveClass('text-warning-text')
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('ModelRow — Zustände', () => {
  it('nicht installiert: Sprache, Grösse, Zusatz und «Herunterladen»', async () => {
    const onDownload = vi.fn()
    show(whisper(), { onDownload })
    expect(screen.getByText(/Hochdeutsch · 1\.5 GB ·/)).toHaveTextContent('Nicht installiert')
    expect(screen.queryByRole('switch')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cohere herunterladen' }))
    expect(onDownload).toHaveBeenCalledOnce()
  })

  it('während eines anderen Downloads ist «Herunterladen» gesperrt', () => {
    show(whisper(), { busy: true })
    expect(screen.getByRole('button', { name: 'Cohere herunterladen' })).toBeDisabled()
  })

  it('Download läuft: Abbrechen, Fortschritt, kein Zusatz', async () => {
    const onCancelDownload = vi.fn()
    show(whisper(), { downloading: true, busy: true, progress: 42, onCancelDownload })
    expect(screen.getByText('Lädt herunter … 42 %')).toBeInTheDocument()
    expect(screen.queryByText(/Nicht installiert/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Download abbrechen' }))
    expect(onCancelDownload).toHaveBeenCalledOnce()
  })

  it('installiert und aus: einschaltbar und löschbar', async () => {
    const onActivate = vi.fn()
    show(whisper({ isInstalled: true }), { onActivate })
    expect(screen.getByRole('button', { name: 'Cohere löschen' })).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('title', 'Einschalten')
    await userEvent.click(toggle())
    expect(onActivate).toHaveBeenCalledOnce()
  })

  it('aktiv mit Alternativen: eingeschaltet, nicht ausschaltbar, nicht löschbar', async () => {
    const onDeactivate = vi.fn()
    show(whisper({ isInstalled: true, isActive: true }), { onDeactivate })
    expect(toggle()).toHaveAttribute('aria-checked', 'true')
    expect(toggle()).toHaveAttribute('aria-disabled', 'true')
    expect(toggle()).toHaveAttribute('title', 'Aktiv. Zum Wechseln ein anderes Modell einschalten')
    expect(screen.queryByRole('button', { name: 'Cohere löschen' })).toBeNull()
    await userEvent.click(toggle())
    expect(onDeactivate).not.toHaveBeenCalled()
  })

  it('einziges Pflichtmodell: «Immer aktiv», gesperrt und abgeschwächt', () => {
    show(cohere({ isInstalled: true, isActive: true }), { fixed: true })
    expect(screen.getByText(/Immer aktiv/)).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-disabled', 'true')
    expect(toggle()).toHaveAttribute('title', 'Wird immer gebraucht')
    expect(toggle()).toHaveClass('opacity-50')
  })

  it('optional und aktiv: ausschaltbar und löschbar', async () => {
    const onDeactivate = vi.fn()
    show(whisper({ isInstalled: true, isActive: true }), { optional: true, onDeactivate })
    expect(screen.getByRole('button', { name: 'Cohere löschen' })).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('title', 'Ausschalten')
    await userEvent.click(toggle())
    expect(onDeactivate).toHaveBeenCalledOnce()
  })

  it('während eines Downloads: Schalter gesperrt, Löschen ausgeblendet', async () => {
    const onActivate = vi.fn()
    show(whisper({ isInstalled: true }), { busy: true, onActivate })
    expect(toggle()).toHaveAttribute('title', 'Während eines Downloads nicht möglich')
    expect(screen.queryByRole('button', { name: 'Cohere löschen' })).toBeNull()
    await userEvent.click(toggle())
    expect(onActivate).not.toHaveBeenCalled()
  })

  it('Pflichtmodelle sind nie löschbar', () => {
    show(cohere({ isInstalled: true }))
    expect(screen.queryByRole('button', { name: 'Cohere löschen' })).toBeNull()
  })
})
