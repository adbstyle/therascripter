import { describe, it, expect, vi } from 'vitest'
import { screen } from '@testing-library/react'
import FirstLaunchScreen from '../FirstLaunchScreen'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi } from '../../test/mockApi'
import { AI_DISCLOSURE, AI_DISCLOSURE_HEADING } from '../../../../shared/ai/disclosure'

describe('FirstLaunchScreen — Datenschutzaussagen (#267)', () => {
  it('zeigt den Kernsatz und hält den vollen Text zugeklappt bereit', async () => {
    window.api = createMockApi({
      modelDownload: {
        checkDiskSpace: vi.fn().mockResolvedValue({
          sufficient: true,
          availableBytes: 100_000_000_000,
          requiredBytes: 6_000_000_000
        })
      }
    })
    renderWithProviders(<FirstLaunchScreen onComplete={vi.fn()} />)

    expect(await screen.findByText(/übermittelt\s+TheraScript nie von sich aus/)).toBeVisible()
    const details = screen.getByText(AI_DISCLOSURE_HEADING).closest('details')!
    expect(details.open).toBe(false)
    for (const { text } of AI_DISCLOSURE) {
      expect(details).toHaveTextContent(text)
    }
  })
})
