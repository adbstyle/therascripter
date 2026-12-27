import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const home = vi.hoisted(() => ({ path: '' }))
const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())
const openPath = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
  dialog: { showOpenDialog: vi.fn().mockResolvedValue({ canceled: true, filePaths: [] }) },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, fn)
  },
  shell: { openPath }
}))

import type { LiteratureImportResult } from '../../../shared/types/Literature'
import { initDatabase, getDatabase, closeDatabase } from '../../db/connection'
import { initLiteratureRuntime } from '../../literature/literatureRuntime'
import { makePdf } from '../../literature/__tests__/pdfFixtures'
import { registerLiteratureHandlers } from '../literature-handlers'

describe('literature:* handlers (#278)', () => {
  const invoke = async (channel: string, args?: unknown): Promise<unknown> =>
    handlers.get(channel)!({}, args)
  let runtime: ReturnType<typeof initLiteratureRuntime>

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'literature-handlers-'))
    initDatabase()
    handlers.clear()
    openPath.mockReset().mockResolvedValue('')
    runtime = initLiteratureRuntime(getDatabase(), {
      queue: { isPausedForRecording: () => false, hasActiveWork: () => false },
      isVectorPhaseRunning: () => false,
      ready: Promise.resolve()
    })
    registerLiteratureHandlers(runtime)
  })

  afterEach(async () => {
    await runtime.stop()
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  it('adds, reads, edits, opens and removes a work without ever answering with a path', async () => {
    const source = join(home.path, 'Artikel.pdf')
    const line = 'A sentence that is long enough to count as the text layer of this page.'
    writeFileSync(source, makePdf([[{ text: line, y: 700 }]]))
    const answers: unknown[] = []
    const call = async (channel: string, args?: unknown): Promise<unknown> => {
      const answer = await invoke(channel, args)
      answers.push(answer)
      return answer
    }

    const { imported } = (await call('literature:import', {
      filePaths: [source]
    })) as LiteratureImportResult
    const workId = imported[0].id
    runtime.processor.start()
    await vi.waitFor(async () =>
      expect(await invoke('literature:get', { workId })).toMatchObject({ textGen: 1 })
    )

    expect(await call('literature:list')).toHaveLength(1)
    await call('literature:get', { workId })
    expect(await call('literature:text', { workId })).toMatchObject({ parts: [{ text: line }] })
    expect(await call('literature:update', { workId, patch: { author: 'Muster' } })).toMatchObject({
      ok: true,
      item: { author: 'Muster' }
    })
    expect(await call('literature:openOriginal', { workId })).toEqual({ ok: true })
    expect(await call('literature:retry', { workId })).toEqual({ ok: true })
    expect(await call('literature:delete', { workId })).toEqual({ ok: true })
    expect(await call('literature:showImportDialog')).toEqual([])
    expect(JSON.stringify(answers)).not.toContain(home.path)
  })

  it('rejects invalid arguments', async () => {
    await expect(invoke('literature:get', {})).rejects.toThrow('literature:get')
    await expect(invoke('literature:import', { filePaths: [] })).rejects.toThrow()
    await expect(invoke('literature:update', { workId: 'a', patch: {} })).rejects.toThrow()
    await expect(invoke('literature:delete', { workId: 'a', path: '/x' })).rejects.toThrow()
  })
})
