// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())
vi.mock('electron', () => ({
  app: {},
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, handler)
  }
}))

import { registerNoteHandlers } from '../note-handlers'

describe('note-handlers (#265)', () => {
  const service = {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    setTitle: vi.fn(),
    assign: vi.fn(),
    unassign: vi.fn(),
    delete: vi.fn(),
    discardIfEmpty: vi.fn(),
    countFromSession: vi.fn()
  }
  const call = (channel: string, args: unknown): unknown => handlers.get(channel)!({}, args)

  beforeEach(() => {
    vi.clearAllMocks()
    registerNoteHandlers(() => service)
  })

  it('reicht geprüfte Angaben weiter', () => {
    call('note:list', { dossierId: undefined })
    call('note:create', { dossierId: 'd1' })
    call('note:save', { id: 'n', text: 'x', baseRev: 1 })
    call('note:assign', { noteId: 'n', dossierId: 'd1' })
    call('note:countFromSession', { sessionId: 's' })
    expect(service.list).toHaveBeenCalledWith(undefined)
    expect(service.create).toHaveBeenCalledWith('d1')
    expect(service.save).toHaveBeenCalledWith({ id: 'n', text: 'x', baseRev: 1 })
    expect(service.assign).toHaveBeenCalledWith('n', 'd1')
    expect(service.countFromSession).toHaveBeenCalledWith('s')
  })

  it('weist Ungültiges ab', () => {
    expect(() => call('note:save', { id: 'n', text: 'x' })).toThrow()
    expect(() => call('note:delete', { noteId: '' })).toThrow()
    expect(service.save).not.toHaveBeenCalled()
  })
})
