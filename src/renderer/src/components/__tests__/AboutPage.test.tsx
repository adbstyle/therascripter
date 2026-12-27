import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import AboutPage from '../AboutPage'
import { createMockApi } from '../../test/mockApi'

beforeEach(() => {
  window.api = createMockApi()
})

const acknowledgment = (name: string): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${name.replace(/[.]/g, '\\$&')} ?[A-Z]`) })

describe('AboutPage', () => {
  it('lists software and models with their license in Acknowledgments', () => {
    render(<AboutPage />)

    expect(acknowledgment('whisper.cpp')).toHaveTextContent('MIT')
    expect(acknowledgment('EmbeddingGemma 2')).toHaveTextContent('Apache License 2.0')
    expect(acknowledgment('Gemma 4 E2B')).toHaveTextContent('Apache License 2.0')
    expect(screen.queryByText('Modelle von Drittanbietern')).not.toBeInTheDocument()

    expect(screen.queryByText(/© Google LLC/)).not.toBeInTheDocument()
    fireEvent.click(acknowledgment('Gemma 4 E2B'))
    expect(screen.getByText(/© Google LLC/)).toBeInTheDocument()
  })

  it('renders a license text only after its entry is opened', () => {
    render(<AboutPage />)
    expect(screen.queryByText(/The ggml authors/)).not.toBeInTheDocument()

    const entry = acknowledgment('llama.cpp')
    expect(entry).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(entry)

    expect(entry).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/The ggml authors/)).toBeInTheDocument()
  })

  it('nennt Version und System in je einer Zeile', async () => {
    window.api.system.aboutInfo = vi.fn().mockResolvedValue({
      version: '0.13.0',
      osVersion: '26.2',
      chip: 'Apple M3',
      totalMemoryGB: 16
    })
    render(<AboutPage />)

    expect(await screen.findByRole('heading', { name: 'TheraScript v0.13.0' })).toBeInTheDocument()
    expect(screen.getByText('macOS 26.2 · Apple M3 · 16 GB RAM')).toBeInTheDocument()
  })
})
