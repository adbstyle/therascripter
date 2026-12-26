// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { TaskQueueService, type ExclusiveJob } from '../TaskQueueService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'

vi.mock('../../utils/ipc-helpers', () => ({ sendToRenderer: vi.fn() }))
vi.mock('../ModelDownloadService', () => ({
  getActiveModelId: vi.fn().mockReturnValue('gemma-4-e2b-summarization'),
  getModelById: vi.fn().mockReturnValue({ id: 'stub', label: 'Stub', sha256: '0'.repeat(64) })
}))
vi.mock('../SettingsService', () => ({ getSettings: () => ({ get: () => ({}) }) }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))

const flush = (ms = 50): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('TaskQueueService — exklusive Jobs (#265)', () => {
  let db: Database.Database
  let queue: TaskQueueService
  let log: string[]
  let active: number
  let maxActive: number
  let releases: Array<() => void>

  const work = async (name: string, signal?: AbortSignal): Promise<void> => {
    active++
    maxActive = Math.max(maxActive, active)
    log.push(name)
    try {
      await new Promise<void>((resolve, reject) => {
        releases.push(resolve)
        signal?.addEventListener('abort', () => reject(new Error('abgebrochen')))
      })
    } finally {
      active--
    }
  }
  const job = (key: string): ExclusiveJob => ({
    key,
    run: (signal) => work(key, signal),
    onCancel: () => log.push(`${key}:onCancel`),
    onSettled: ({ status }) => log.push(`${key}:${status}`)
  })
  const release = async (): Promise<void> => {
    releases.shift()?.()
    await flush()
  }
  const enqueueSession = (): void => {
    const id = new SessionRepository(db).create({
      title: 'T',
      type: 'audio',
      status: 'queued'
    }).id
    queue.enqueuePipeline(id, 'audio')
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    queue = new TaskQueueService(db)
    log = []
    active = 0
    maxActive = 0
    releases = []
    for (const type of [
      'diarization',
      'transcription',
      'alignment',
      'anonymization',
      'summarization'
    ] as const) {
      queue.registerExecutor(type, { execute: (_t, _p, signal) => work(type, signal) })
    }
  })

  afterEach(async () => {
    await queue.shutdown(500)
    db.close()
  })

  it('wartet auf den laufenden Schritt, läuft vor dem nächsten, nie zwei zugleich', async () => {
    queue.setBeforeTaskHook(async () => {
      log.push('hook')
    })
    queue.start()
    enqueueSession()
    await flush()
    queue.enqueueJob(job('note'))
    expect(queue.enqueueJob(job('note'))).toBe(false)
    await flush()
    expect(log).toEqual(['hook', 'diarization'])
    await release()
    expect(log).toEqual(['hook', 'diarization', 'hook', 'note'])
    await release()
    expect(log.slice(4)).toEqual(['note:done', 'hook', 'transcription'])
    expect(maxActive).toBe(1)
  })

  it('zählt als Arbeit, auch wartend; während der Aufnahme wartet er', async () => {
    const paused: boolean[] = []
    queue.setRecordingPause(true)
    queue.enqueueJob({ ...job('note'), onPauseChanged: (value) => paused.push(value) })
    await flush()
    expect(log).toEqual([])
    expect(queue.hasWork()).toBe(true)
    expect(queue.hasActiveWork()).toBe(false)
    queue.setRecordingPause(false)
    expect(paused).toEqual([false])
    await flush()
    expect(log).toEqual(['note'])
    expect(queue.hasActiveWork()).toBe(true)
    await release()
    expect(queue.hasWork()).toBe(false)
  })

  it('bricht wartend und laufend ab', async () => {
    queue.setRecordingPause(true)
    queue.enqueueJob(job('a'))
    queue.cancelJob('a')
    expect(log).toEqual(['a:onCancel', 'a:cancelled'])
    queue.setRecordingPause(false)
    log = []
    queue.enqueueJob(job('b'))
    await flush()
    queue.cancelJob('b')
    await flush()
    expect(log).toEqual(['b', 'b:onCancel', 'b:cancelled'])
    expect(queue.isProcessing()).toBe(false)
  })

  it('ein im Hook abgebrochener Job startet nicht', async () => {
    let done: () => void = () => {}
    queue.setBeforeTaskHook(() => new Promise<void>((resolve) => (done = resolve)))
    queue.enqueueJob(job('a'))
    await flush()
    queue.cancelJob('a')
    done()
    await flush()
    expect(log).toEqual(['a:onCancel', 'a:cancelled'])
    expect(queue.isProcessing()).toBe(false)
  })

  it('Beenden bricht den laufenden und den wartenden Job ab', async () => {
    queue.enqueueJob(job('a'))
    await flush()
    queue.enqueueJob(job('b'))
    await queue.shutdown(500)
    expect(log).toEqual(['a', 'b:onCancel', 'b:cancelled', 'a:onCancel', 'a:cancelled'])
    expect(queue.enqueueJob(job('c'))).toBe(false)
  })

  it('meldet einen Fehler, ohne seinen Text zu protokollieren', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    queue.enqueueJob({
      ...job('a'),
      run: async () => {
        throw new Error('Geheimtext')
      }
    })
    await flush()
    expect(log).toEqual(['a:failed'])
    expect(JSON.stringify(error.mock.calls)).not.toContain('Geheimtext')
    error.mockRestore()
  })

  it('lässt einen im Hook eingereihten Job nicht liegen, wenn der Task verschwindet', async () => {
    let done: () => void = () => {}
    queue.setBeforeTaskHook(() => new Promise<void>((resolve) => (done = resolve)))
    queue.start()
    enqueueSession()
    await flush()
    queue.enqueueJob(job('a'))
    db.prepare('DELETE FROM sessions').run()
    queue.setBeforeTaskHook(async () => {})
    done()
    await flush()
    expect(log).toEqual(['a'])
    await release()
  })
})
