// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, fn)
  }
}))
vi.mock('../../ai/aiRuntime', () => ({ getAiRuntime: vi.fn() }))

import { registerAiHandlers } from '../ai-handlers'

const service = {
  overview: vi.fn(),
  setUp: vi.fn(),
  remove: vi.fn(),
  accept: vi.fn(),
  decline: vi.fn(),
  rename: vi.fn(),
  setRights: vi.fn(),
  deleteConnection: vi.fn(),
  notes: vi.fn(),
  deleteNote: vi.fn()
}

const invoke = (channel: string, args?: unknown): unknown => handlers.get(channel)!({}, args)

describe('ai-handlers', () => {
  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
    registerAiHandlers(() => service)
  })

  it('reicht gültige Aufrufe weiter', () => {
    invoke('ai:overview')
    invoke('ai:setUp', { client: 'claude-code' })
    invoke('ai:remove', { client: 'claude-desktop', confirmed: true })
    const rights = [{ dossierId: 'd1', right: 'write' }]
    invoke('ai:accept', { requestId: 'r1', name: 'Praxis', rights })
    invoke('ai:decline', { requestId: 'r1' })
    expect(service.overview).toHaveBeenCalled()
    expect(service.setUp).toHaveBeenCalledWith('claude-code')
    expect(service.remove).toHaveBeenCalledWith('claude-desktop', true)
    expect(service.accept).toHaveBeenCalledWith('r1', 'Praxis', rights)
    expect(service.decline).toHaveBeenCalledWith('r1')
  })

  it('reicht Ändern und Löschen weiter (#240)', () => {
    const rights = [{ dossierId: 'd1', right: 'read' }]
    invoke('ai:rename', { connectionId: 'c1', name: 'Praxis' })
    invoke('ai:setRights', { connectionId: 'c1', rights })
    invoke('ai:deleteConnection', { connectionId: 'c1' })
    expect(service.rename).toHaveBeenCalledWith('c1', 'Praxis')
    expect(service.setRights).toHaveBeenCalledWith('c1', rights)
    expect(service.deleteConnection).toHaveBeenCalledWith('c1')
  })

  it.each([
    ['ai:rename', { connectionId: 'c1', name: '  ' }],
    ['ai:rename', { connectionId: 'c1', name: 'x', extra: 1 }],
    ['ai:rename', { connectionId: '', name: 'x' }],
    ['ai:setRights', { connectionId: 'c1', rights: [{ dossierId: 'd', right: 'admin' }] }],
    ['ai:setRights', { connectionId: 'c1', rights: [], extra: 1 }],
    ['ai:deleteConnection', { connectionId: 'c1', client: 'claude-code' }],
    ['ai:deleteConnection', {}],
    ['ai:setUp', { client: 'andere' }],
    ['ai:setUp', undefined],
    ['ai:remove', { client: 'claude-code' }],
    ['ai:remove', { client: 'claude-code', confirmed: 'ja' }],
    ['ai:accept', { requestId: 'r1', name: '  ', rights: [] }],
    ['ai:accept', { requestId: 'r1', name: 'x'.repeat(61), rights: [] }],
    ['ai:accept', { requestId: 'r1', name: 'x', rights: [{ dossierId: 'd', right: 'admin' }] }],
    ['ai:accept', { requestId: 'r1', name: 'x', rights: [], extra: 1 }],
    ['ai:decline', {}]
  ])('%s weist %j ab', (channel, args) => {
    expect(() => invoke(channel, args)).toThrow(/ungültige Argumente/)
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled()
  })

  it('prüft KI-Notizen (#265): genau ein Ziel, keine weiteren Felder', () => {
    invoke('ai:notes', { sessionId: 's1' })
    invoke('ai:notes', { dossierId: 'd1' })
    invoke('ai:deleteNote', { noteId: 'n1' })
    expect(service.notes).toHaveBeenNthCalledWith(1, { sessionId: 's1' })
    expect(service.notes).toHaveBeenNthCalledWith(2, { dossierId: 'd1' })
    expect(service.deleteNote).toHaveBeenCalledWith('n1')

    for (const args of [undefined, {}, { sessionId: 's1', dossierId: 'd1' }, { sessionId: '' }]) {
      expect(() => invoke('ai:notes', args)).toThrow()
    }
    expect(() => invoke('ai:deleteNote', { noteId: 'x'.repeat(65) })).toThrow()
    expect(service.notes).toHaveBeenCalledTimes(2)
  })
})
