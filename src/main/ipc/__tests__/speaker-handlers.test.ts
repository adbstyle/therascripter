import { describe, it, expect, beforeEach, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, fn)
  },
  ipcRenderer: {
    invoke: async (channel: string, args?: unknown) => invoke(channel, args)
  },
  app: { getPath: () => '/mock/home' },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { registerSpeakerHandlers } from '../speaker-handlers'
import { speakerApi } from '../../../preload/api/speakers'
import type { AssignSpeakerInput } from '../../../shared/types/Speakers'

function invoke(channel: string, args?: unknown): unknown {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`no handler for ${channel}`)
  return handler({}, args)
}

/** So legt die Migration 022 die Klient:in 1 bestehender Dossiers an. */
const MIGRATED_PERSON_ID = '0123456789abcdef0123456789abcdef'

describe('speaker IPC handlers (#257)', () => {
  const person = {
    id: 'p1',
    dossierId: 'd1',
    role: 'Mutter',
    number: 1,
    isOwner: false,
    sessionCount: 0
  }
  const view = { dossierId: 'd1', dossierCount: 1, speakers: {} }
  const people = {
    list: vi.fn(() => [person]),
    customRoles: vi.fn(() => ['Stiefvater']),
    add: vi.fn(() => ({ ok: true, person })),
    changeRole: vi.fn(() => ({ ok: false, reason: 'invalid-role' })),
    remove: vi.fn(() => ({ ok: false, reason: 'owner' }))
  }
  const speakers = {
    view: vi.fn(() => view),
    names: vi.fn(() => ({ s1: { A: 'Klient:in 1' } })),
    assign: vi.fn(() => ({ ok: true, view })),
    swap: vi.fn(() => ({ ok: false, reason: 'not-found' }))
  }
  const assignInput: AssignSpeakerInput = {
    sessionId: 's1',
    dossierId: 'd1',
    speakerKey: 'A',
    speakerKeys: ['A', 'B'],
    target: { kind: 'person', personId: MIGRATED_PERSON_ID }
  }

  beforeEach(() => {
    handlers.clear()
    vi.clearAllMocks()
    registerSpeakerHandlers(() => ({ people, speakers }) as never)
  })

  function expectNoServiceCall(): void {
    for (const method of [...Object.values(people), ...Object.values(speakers)]) {
      expect(method).not.toHaveBeenCalled()
    }
  }

  it('registers every channel', () => {
    expect([...handlers.keys()].sort()).toEqual([
      'speakers:addPerson',
      'speakers:assign',
      'speakers:changeRole',
      'speakers:customRoles',
      'speakers:names',
      'speakers:people',
      'speakers:removePerson',
      'speakers:swap',
      'speakers:view'
    ])
  })

  it('connects the preload API for people to the service', async () => {
    await expect(speakerApi.people('d1')).resolves.toEqual([person])
    await expect(speakerApi.customRoles()).resolves.toEqual(['Stiefvater'])
    await expect(speakerApi.addPerson('d1', 'Mutter')).resolves.toEqual({ ok: true, person })
    await expect(speakerApi.changeRole('p1', 'Ort')).resolves.toEqual({
      ok: false,
      reason: 'invalid-role'
    })
    await expect(speakerApi.removePerson(MIGRATED_PERSON_ID)).resolves.toEqual({
      ok: false,
      reason: 'owner'
    })

    expect(people.list).toHaveBeenCalledWith('d1')
    expect(people.add).toHaveBeenCalledWith('d1', 'Mutter')
    expect(people.changeRole).toHaveBeenCalledWith('p1', 'Ort')
    expect(people.remove).toHaveBeenCalledWith(MIGRATED_PERSON_ID)
  })

  it('connects the preload API for speakers to the service', async () => {
    await expect(speakerApi.view('s1', 'd1')).resolves.toEqual(view)
    await expect(speakerApi.names(['s1'], 'd1')).resolves.toEqual({ s1: { A: 'Klient:in 1' } })
    await expect(speakerApi.assign(assignInput)).resolves.toEqual({ ok: true, view })
    await expect(speakerApi.swap('s1', 'd1', ['A', 'B'])).resolves.toEqual({
      ok: false,
      reason: 'not-found'
    })

    expect(speakers.view).toHaveBeenCalledWith('s1', 'd1')
    expect(speakers.names).toHaveBeenCalledWith(['s1'], 'd1')
    expect(speakers.assign).toHaveBeenCalledWith(assignInput)
    expect(speakers.swap).toHaveBeenCalledWith({
      sessionId: 's1',
      dossierId: 'd1',
      speakerKeys: ['A', 'B']
    })
  })

  it('accepts requests without a dossier', async () => {
    await speakerApi.view('s1')
    await speakerApi.names(['s1'])
    await speakerApi.assign({
      ...assignInput,
      dossierId: null,
      target: { kind: 'self' }
    })

    expect(speakers.view).toHaveBeenCalledWith('s1', undefined)
    expect(speakers.names).toHaveBeenCalledWith(['s1'], undefined)
    expect(speakers.assign).toHaveBeenCalledWith({
      ...assignInput,
      dossierId: null,
      target: { kind: 'self' }
    })
  })

  it('accepts values at the limits', () => {
    const key = 'k'.repeat(20)
    invoke('speakers:assign', {
      ...assignInput,
      speakerKey: key,
      speakerKeys: Array(50).fill(key),
      target: { kind: 'none' }
    })
    invoke('speakers:names', { sessionIds: Array(500).fill('s1') })

    expect(speakers.assign).toHaveBeenCalledOnce()
    expect(speakers.names).toHaveBeenCalledOnce()
  })

  it('leaves the rules for roles to the service, apart from an upper bound', () => {
    for (const role of ['', '[Ort]', 'x'.repeat(200)]) {
      invoke('speakers:addPerson', { dossierId: 'd1', role })
      invoke('speakers:changeRole', { personId: 'p1', role })
      expect(people.add).toHaveBeenLastCalledWith('d1', role)
      expect(people.changeRole).toHaveBeenLastCalledWith('p1', role)
      const input = { ...assignInput, target: { kind: 'newPerson', role } }
      invoke('speakers:assign', input)
      expect(speakers.assign).toHaveBeenLastCalledWith(input)
    }
    vi.clearAllMocks()

    const role = 'x'.repeat(201)
    expect(() => invoke('speakers:addPerson', { dossierId: 'd1', role })).toThrow(
      /speakers:addPerson/
    )
    expect(() => invoke('speakers:changeRole', { personId: 'p1', role })).toThrow(
      /speakers:changeRole/
    )
    expectNoServiceCall()
  })

  it.each([
    ['speakers:people', { dossierId: 'd1' }],
    ['speakers:addPerson', { dossierId: 'd1', role: 'Mutter' }],
    ['speakers:changeRole', { personId: 'p1', role: 'Mutter' }],
    ['speakers:removePerson', { personId: 'p1' }],
    ['speakers:view', { sessionId: 's1' }],
    ['speakers:names', { sessionIds: ['s1'] }],
    ['speakers:assign', assignInput],
    ['speakers:swap', { sessionId: 's1', dossierId: 'd1', speakerKeys: ['A', 'B'] }]
  ])('%s rejects additional and missing fields', (channel, valid) => {
    expect(() => invoke(channel, { ...valid, extra: true })).toThrow(`IPC ${channel}`)
    expect(() => invoke(channel, {})).toThrow(`IPC ${channel}`)
    expectNoServiceCall()
  })

  it.each([
    ['a speaker key over 20 characters', { speakerKey: 'k'.repeat(21) }],
    ['an empty speaker key', { speakerKey: '' }],
    ['a listed key over 20 characters', { speakerKeys: ['A', 'k'.repeat(21)] }],
    ['more than 50 speaker keys', { speakerKeys: Array(51).fill('A') }],
    ['an unknown target', { target: { kind: 'voice' } }],
    ['a person target without id', { target: { kind: 'person' } }],
    ['a new person without role', { target: { kind: 'newPerson' } }],
    ['a new person with a long role', { target: { kind: 'newPerson', role: 'x'.repeat(201) } }],
    ['a new person with an id', { target: { kind: 'newPerson', role: 'Kind', personId: 'p1' } }],
    ['additional fields in the target', { target: { kind: 'self', personId: 'p1' } }]
  ])('speakers:assign rejects %s', (_case, change) => {
    expect(() => invoke('speakers:assign', { ...assignInput, ...change })).toThrow(
      /IPC speakers:assign/
    )
    expectNoServiceCall()
  })

  it('rejects more than 500 sessions', () => {
    expect(() => invoke('speakers:names', { sessionIds: Array(501).fill('s1') })).toThrow(
      /IPC speakers:names/
    )
    expectNoServiceCall()
  })

  it.each([[['A']], [['A', 'B', 'C']], [['A', 'k'.repeat(21)]]])(
    'speakers:swap rejects the keys %j',
    (speakerKeys) => {
      expect(() =>
        invoke('speakers:swap', { sessionId: 's1', dossierId: 'd1', speakerKeys })
      ).toThrow(/IPC speakers:swap/)
      expectNoServiceCall()
    }
  )
})
