import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ModelsSettings from '../ModelsSettings'
import { ToastProvider } from '../../../contexts/ToastContext'
import { createMockApi } from '../../../test/mockApi'
import { _resetModelDownloadForTests } from '../../../stores/modelDownload'
import type { ModelCatalogEntry } from '../../../../../shared/validation/model-catalog-schemas'

function entry(
  group: ModelCatalogEntry['group'],
  label: string,
  over: Partial<ModelCatalogEntry> = {}
): ModelCatalogEntry {
  return {
    id: label.toLowerCase(),
    label,
    group,
    sizeBytes: 60_000_000,
    isRequired: false,
    isInstalled: false,
    isActive: false,
    ...over
  }
}

const installed = { isInstalled: true, isActive: true }
let catalog: Record<string, ModelCatalogEntry[]>

beforeEach(() => {
  _resetModelDownloadForTests()
  catalog = {
    asr: [entry('asr', 'Whisper'), entry('asr', 'Cohere', { ...installed, isRequired: true })],
    diarization: [entry('diarization', 'Suite', { ...installed, isRequired: true })],
    ner: [entry('ner', 'Flair', { ...installed, isRequired: true })],
    summarization: [entry('summarization', 'Gemma', installed)]
  }
  window.api = createMockApi({
    modelCatalog: { list: vi.fn(async (group: string) => catalog[group]) },
    search: { open: vi.fn().mockResolvedValue({ model: { status: 'ready' } }) }
  })
})

async function show(): Promise<ReturnType<typeof render>> {
  const view = render(
    <ToastProvider>
      <ModelsSettings />
    </ToastProvider>
  )
  await act(async () => {})
  return view
}

const group = (name: string): HTMLElement => screen.getByRole('region', { name })
const names = (name: string): (string | null)[] =>
  within(group(name))
    .getAllByRole('heading', { level: 4 })
    .map((h) => h.textContent)

describe('ModelsSettings', () => {
  it('zeigt das Pflichtmodell zuerst und sonst die Katalogreihenfolge', async () => {
    await show()
    expect(names('Spracherkennung')).toEqual(['Cohere', 'Whisper'])
    expect(names('Sprechererkennung')).toEqual(['Diarization Community 1', 'Diarization 3.1'])
    expect(names('Suche')).toEqual(['Suchmodell'])
    expect(group('Sprechererkennung')).toHaveTextContent('Paket pyannote · 60 MB')
  })

  it('zeigt ohne installiertes Paket eine Zeile mit «Herunterladen»', async () => {
    catalog.diarization = [entry('diarization', 'Suite', { isRequired: true })]
    await show()
    expect(names('Sprechererkennung')).toEqual(['Suite'])
    expect(screen.getByRole('button', { name: 'Suite herunterladen' })).toBeInTheDocument()
  })

  it('sperrt das einzige Pflichtmodell', async () => {
    await show()
    const flair = screen.getByRole('switch', { name: 'Flair verwenden' })
    expect(flair).toHaveAttribute('aria-disabled', 'true')
    expect(flair).toHaveAttribute('title', 'Wird immer gebraucht')
    expect(screen.queryByRole('button', { name: 'Flair löschen' })).not.toBeInTheDocument()
  })

  it('schaltet das optionale Modell aus und löscht es nach Rückfrage', async () => {
    await show()
    await userEvent.click(screen.getByRole('switch', { name: 'Gemma verwenden' }))
    expect(window.api.modelCatalog.clearActive).toHaveBeenCalledWith('summarization')

    await userEvent.click(screen.getByRole('button', { name: 'Gemma löschen' }))
    const dialog = screen.getByRole('dialog', { name: 'Gemma löschen?' })
    expect(dialog).toHaveTextContent('60 MB werden freigegeben. Sie können das Modell später')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Löschen' }))
    expect(window.api.modelCatalog.delete).toHaveBeenCalledWith('gemma')
  })

  it('zeigt einen laufenden Download auch nach Schliessen und erneutem Öffnen', async () => {
    let finish = (): void => {}
    window.api.modelCatalog.download = vi.fn(
      () => new Promise<ModelCatalogEntry[]>((resolve) => (finish = () => resolve([])))
    )
    const first = await show()
    await userEvent.click(screen.getByRole('button', { name: 'Whisper herunterladen' }))
    first.unmount()

    await show()
    expect(screen.getByRole('button', { name: 'Download abbrechen' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Gemma verwenden' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )

    catalog.asr = [entry('asr', 'Whisper', { isInstalled: true })]
    await act(async () => finish())
    expect(screen.queryByRole('button', { name: 'Download abbrechen' })).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Whisper verwenden' })).toBeInTheDocument()
  })
})
