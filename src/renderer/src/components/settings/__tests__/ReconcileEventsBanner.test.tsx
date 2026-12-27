import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import ReconcileEventsBanner from '../ReconcileEventsBanner'
import type { ReconcileEvent } from '../../../../../shared/types/ReconcileEvent'

const event = (over: Partial<ReconcileEvent>): ReconcileEvent => ({
  id: 'e1',
  timestamp: '2026-10-11T09:45:00.000Z',
  group: 'summarization',
  fromModelId: 'gemma-summarization',
  toModelId: null,
  reason: 'model-retired',
  status: 'pending',
  ...over
})

describe('ReconcileEventsBanner', () => {
  it('nennt jede Anpassung, den Schlusssatz aber nur einmal, ohne Zeitstempel', () => {
    render(
      <ReconcileEventsBanner
        events={[event({}), event({ id: 'e2', group: 'asr' })]}
        onDismiss={vi.fn()}
      />
    )

    expect(screen.getAllByText(/^Grund:/)).toHaveLength(2)
    expect(screen.getByText(/Sie können die Auswahl unten jederzeit/)).toBeInTheDocument()
    expect(screen.queryByText(/2026/)).not.toBeInTheDocument()
  })

  it('names a retired model by its label, not its catalog id', () => {
    render(
      <ReconcileEventsBanner
        events={[event({ fromLabel: 'Gemma 3 4B Instruct', toLabel: null })]}
        onDismiss={vi.fn()}
      />
    )

    expect(screen.getByText(/Bisher aktiv: Gemma 3 4B Instruct\./)).toBeInTheDocument()
    expect(screen.queryByText(/gemma-summarization/)).not.toBeInTheDocument()
    expect(screen.getByText(/wird nicht mehr unterstützt/)).toBeInTheDocument()
  })

  it('falls back to the id for events persisted without labels', () => {
    render(
      <ReconcileEventsBanner events={[event({ reason: 'group-cleared' })]} onDismiss={vi.fn()} />
    )

    expect(screen.getByText(/Bisher aktiv: gemma-summarization\./)).toBeInTheDocument()
  })

  it('says an installed successor was activated when a retired model was replaced', () => {
    render(
      <ReconcileEventsBanner
        events={[
          event({
            group: 'asr',
            fromModelId: 'whisper-large-v3-turbo-swiss',
            fromLabel: 'Whisper Large V3 Turbo (Swiss-German)',
            toModelId: 'whisper-large-v3-turbo',
            toLabel: 'Whisper Large V3 Turbo'
          })
        ]}
        onDismiss={vi.fn()}
      />
    )

    expect(screen.getByText(/Jetzt aktiv: Whisper Large V3 Turbo\./)).toBeInTheDocument()
    expect(screen.getByText(/ein installiertes Modell wurde aktiviert/)).toBeInTheDocument()
    expect(screen.queryByText(/Nachfolger unten herunterladen/)).not.toBeInTheDocument()
  })

  it('explains a changed default without startup wording and offers the way back', () => {
    render(
      <ReconcileEventsBanner
        events={[
          event({
            group: 'asr',
            reason: 'default-changed',
            fromModelId: 'whisper-large-v3-turbo',
            fromLabel: 'Whisper Large V3 Turbo',
            toModelId: 'cohere-transcribe-2',
            toLabel: 'Cohere Transcribe 2'
          })
        ]}
        onDismiss={vi.fn()}
      />
    )

    expect(screen.getByText(/Jetzt aktiv: Cohere Transcribe 2\./)).toBeInTheDocument()
    expect(screen.getByText(/Neues Standardmodell aktiviert/)).toBeInTheDocument()
    expect(screen.getByText(/zurückwechseln\./)).toBeInTheDocument()
    expect(screen.queryByText(/Beim Start der App/)).not.toBeInTheDocument()
  })
})
