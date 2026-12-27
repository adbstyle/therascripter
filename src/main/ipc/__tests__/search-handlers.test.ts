import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: { isPackaged: false } }))

import {
  handleSearchOpen,
  handleSearchRetryModel,
  handleSearchQuery,
  handleSearchRecentClear,
  handleSearchRecentList,
  handleSearchRecentRemember,
  handleSearchSemantic,
  SemanticRequestTracker
} from '../search-handlers'

function service() {
  return {
    query: vi.fn((input) => ({
      requestId: input.requestId,
      dossiers: [],
      results: [],
      truncated: false,
      literature: null,
      semantic: 'pending' as const
    })),
    semantic: vi.fn(),
    listRecent: vi.fn(() => [{ query: 'a', usedAt: 'x' }]),
    rememberRecent: vi.fn(),
    clearRecent: vi.fn()
  }
}

describe('search IPC handlers', () => {
  it('validates search:query and passes it on', () => {
    const s = service()
    const input = { requestId: 3, query: 'Angst', scope: { kind: 'dossier', dossierId: 'd1' } }
    expect(handleSearchQuery(s, input)).toMatchObject({ requestId: 3, semantic: 'pending' })
    expect(s.query).toHaveBeenCalledWith(input)
  })

  it('rejects empty, too long, control-character and unknown-field payloads', () => {
    const s = service()
    const base = { requestId: 1, scope: { kind: 'all' } }
    for (const bad of [
      { ...base, query: '' },
      { ...base, query: '   ' },
      { ...base, query: 'x'.repeat(201) },
      { ...base, query: 'a\u0000b' },
      { ...base, query: 'a', extra: 1 },
      { ...base, query: 'a', scope: { kind: 'dossier' } },
      { requestId: -1, query: 'a', scope: { kind: 'all' } }
    ]) {
      expect(() => handleSearchQuery(s, bad)).toThrow(/search:query/)
    }
    expect(s.query).not.toHaveBeenCalled()
  })

  it('handles the recent queries', () => {
    const s = service()
    expect(handleSearchRecentList(s)).toEqual([{ query: 'a', usedAt: 'x' }])
    handleSearchRecentRemember(s, { query: 'Angst' })
    expect(s.rememberRecent).toHaveBeenCalledWith('Angst')
    expect(() => handleSearchRecentRemember(s, { query: '' })).toThrow()
    handleSearchRecentClear(s)
    expect(s.clearRecent).toHaveBeenCalled()
  })

  it('validates search:semantic and lets a newer request of the same window supersede an older one', async () => {
    const tracker = new SemanticRequestTracker()
    const seen: Array<() => boolean> = []
    const s = {
      semantic: vi.fn(
        async (input: { requestId: number }, opts: { isSuperseded?: () => boolean }) => {
          seen.push(opts.isSuperseded!)
          await new Promise((r) => setTimeout(r, 10))
          return {
            requestId: input.requestId,
            dossiers: [],
            results: [],
            truncated: false,
            literature: null,
            semantic: opts.isSuperseded!() ? ('superseded' as const) : ('complete' as const)
          }
        }
      )
    }
    const q = (requestId: number) => ({ requestId, query: 'Angst', scope: { kind: 'all' } })
    const first = handleSearchSemantic(s, tracker, 1, q(1))
    const other = handleSearchSemantic(s, tracker, 2, q(1))
    const second = handleSearchSemantic(s, tracker, 1, q(2))
    expect((await first).semantic).toBe('superseded')
    expect((await second).semantic).toBe('complete')
    expect((await other).semantic).toBe('complete')
    await expect(handleSearchSemantic(s, tracker, 1, { query: '' })).rejects.toThrow(
      /search:semantic/
    )
  })

  it('search:open und search:retryModel liefern den Stand des Suchmodells (#210 AK 4/5)', async () => {
    const availability = {
      get: vi.fn(() => ({
        model: { status: 'downloading' as const, progress: 12 },
        semantic: 'model-missing' as const
      })),
      retryModel: vi.fn(async () => ({
        model: { status: 'ready' as const },
        semantic: 'ready' as const
      }))
    }
    expect(handleSearchOpen(availability)).toEqual({
      model: { status: 'downloading', progress: 12 },
      semantic: 'model-missing'
    })
    expect(await handleSearchRetryModel(availability)).toEqual({
      model: { status: 'ready' },
      semantic: 'ready'
    })
    expect(availability.retryModel).toHaveBeenCalledTimes(1)
  })

  it('search:open preloads through open() when the provider has it (#209 AK 16)', () => {
    const open = vi.fn(() => ({
      model: { status: 'ready' as const },
      semantic: 'loading' as const
    }))
    const get = vi.fn()
    expect(handleSearchOpen({ get, open, retryModel: vi.fn() })).toEqual({
      model: { status: 'ready' },
      semantic: 'loading'
    })
    expect(open).toHaveBeenCalledTimes(1)
    expect(get).not.toHaveBeenCalled()
  })

  it('the overall search and a dossier search of the same window do not supersede each other', () => {
    const tracker = new SemanticRequestTracker()
    const all = tracker.begin(1, 1, { kind: 'all' })
    const dossier = tracker.begin(1, 2, { kind: 'dossier', dossierId: 'd1' })
    expect(all()).toBe(false)
    expect(dossier()).toBe(false)
    tracker.begin(1, 3, { kind: 'all' })
    expect(all()).toBe(true)
    expect(dossier()).toBe(false)
  })
})

describe('search IPC handlers for the literature scopes (#282)', () => {
  const empty = {
    dossiers: [],
    results: [],
    truncated: false,
    semantic: 'pending' as const,
    literature: null
  }

  it('passes the scope of search:open on and rejects other fields', () => {
    const open = vi.fn()
    const availability = { get: vi.fn(), open, retryModel: vi.fn() }
    handleSearchOpen(availability, { scope: { kind: 'work', workId: 'w1' } })
    expect(open).toHaveBeenLastCalledWith({ kind: 'work', workId: 'w1' })
    handleSearchOpen(availability, undefined)
    expect(open).toHaveBeenLastCalledWith(undefined)
    expect(() => handleSearchOpen(availability, { extra: 1 })).toThrow(/search:open/)
  })

  it('lets a newer search:query of the same scope supersede the older one', async () => {
    const tracker = new SemanticRequestTracker()
    const caller = { tracker, windowId: 7 }
    const seen: Array<() => boolean> = []
    const query = vi.fn(async (input, options) => {
      seen.push(options.isSuperseded)
      await new Promise((r) => setImmediate(r))
      return { ...empty, requestId: input.requestId }
    })
    const input = { query: 'Angst', scope: { kind: 'library' } }
    const first = handleSearchQuery({ query }, { ...input, requestId: 1 }, caller)
    const second = handleSearchQuery({ query }, { ...input, requestId: 2 }, caller)
    expect(seen.map((superseded) => superseded())).toEqual([true, false])
    await Promise.all([first, second])
  })
})
