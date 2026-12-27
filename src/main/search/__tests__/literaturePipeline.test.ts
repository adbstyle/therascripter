// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { writeFileSync } from 'fs'
import {
  SEARCH_LITERATURE_THRESHOLD,
  SEARCH_LITERATURE_WORK_THRESHOLD
} from '../../../shared/search-config'
import { runLiteraturePipeline } from './referencePipeline'
import { DEFAULT_LITERATURE_DIR, calibrateSingleWork } from './literatureSet'
import { loadQrels } from './referenceSet'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'

// The measurement of the literature search without the model: the pipeline of
// the quality test runs with the stand-in, so it cannot break unnoticed.

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))
vi.mock('../../utils/ipc-helpers', () => ({ sendToRenderer: vi.fn() }))

describe('literature reference pipeline', () => {
  it('locks the thresholds to the documented values (docs/product/features/search.md)', () => {
    expect(SEARCH_LITERATURE_THRESHOLD).toBe(0.68)
    expect(SEARCH_LITERATURE_WORK_THRESHOLD).toBe(0.64)
  })

  it('runs over the reference set and ranks as LiteratureSearch does', async () => {
    const { run } = await runLiteraturePipeline(
      'stand-in',
      { referenceDir: DEFAULT_LITERATURE_DIR, python: '', model: TEST_MODEL },
      {
        embedDocuments: async (texts) => texts.map((t) => fakeEmbed(t)),
        embedQuery: async (text) => fakeEmbed(text)
      }
    )
    expect(new Set(run.sections.map((s) => s.sessionId)).size).toBe(16)
    expect(run.queries.length).toBeGreaterThan(100)
    expect(run.queries.some((q) => q.exact.length > 0)).toBe(true)
    const [all, none] = calibrateSingleWork(run, loadQrels(DEFAULT_LITERATURE_DIR), [-1, 2])
    expect(all.relevantShown).toBeGreaterThan(none.relevantShown)
    expect(none.irrelevantEmpty).toBeGreaterThan(all.irrelevantEmpty)
    const out = process.env.THERASCRIPT_LITERATURE_STANDIN_OUT
    if (out) writeFileSync(out, JSON.stringify(run))
  }, 120_000)
})
