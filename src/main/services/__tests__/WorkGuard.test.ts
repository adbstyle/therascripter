// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as string | null,
  work: false,
  download: false,
  importing: false
}))
vi.mock('../../ipc/recording-handlers', () => ({ getActiveSessionId: () => state.session }))
vi.mock('../TaskQueueService', () => ({ getTaskQueue: () => ({ hasWork: () => state.work }) }))
vi.mock('../ModelDownloadService', () => ({ isModelDownloadRunning: () => state.download }))
vi.mock('../../literature/LiteratureImport', () => ({
  isLiteratureImportRunning: () => state.importing
}))

import { currentWork } from '../WorkGuard'

describe('currentWork', () => {
  beforeEach(() => {
    Object.assign(state, { session: null, work: false, download: false, importing: false })
  })

  it('is null while nothing runs', () => {
    expect(currentWork()).toBeNull()
  })

  it('counts a running import of literature as processing', () => {
    state.importing = true
    expect(currentWork()).toBe('processing')
    state.session = 'session'
    expect(currentWork()).toBe('recording')
  })

  it('names a download', () => {
    state.download = true
    expect(currentWork()).toBe('download')
  })
})
