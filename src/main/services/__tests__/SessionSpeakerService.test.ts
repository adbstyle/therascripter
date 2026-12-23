import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))

const events = vi.hoisted(() => ({ sessions: 0, dossiers: 0 }))
vi.mock('../ChangeEvents', () => ({
  notifySessionsChanged: () => {
    events.sessions++
  },
  notifyDossiersChanged: () => {
    events.dossiers++
  },
  notifyExportOutdated: () => {}
}))

import { SessionSpeakerService } from '../SessionSpeakerService'
import { DossierPeopleService } from '../DossierPeopleService'
import { DossierService } from '../DossierService'
import { SessionDossierService } from '../SessionDossierService'
import { SessionService } from '../SessionService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { speakerNamesOf } from '../../../shared/utils/speakerNames'
import type { SpeakerResult, SpeakerTarget, SpeakerView } from '../../../shared/types/Speakers'

const SELF: SpeakerTarget = { kind: 'self' }
const NONE: SpeakerTarget = { kind: 'none' }
const person = (personId: string): SpeakerTarget => ({ kind: 'person', personId })

describe('SessionSpeakerService', () => {
  let db: Database.Database
  let service: SessionSpeakerService
  let people: DossierPeopleService
  let sessionId: string
  let anna: string
  let ben: string
  let owner: string
  let benOwner: string

  const n = speakerNamesOf

  function createDossier(firstName: string): string {
    const result = new DossierService(db).create({ firstName, lastName: 'Test' })
    if (!result.ok) throw new Error(result.reason)
    return result.dossier.id
  }

  function addPerson(dossierId: string, role: string): string {
    const result = people.add(dossierId, role)
    if (!result.ok) throw new Error(result.reason)
    return result.person.id
  }

  const createSession = (): string => new SessionService(db).createSession('Sitzung', 'audio').id

  /** `day` bestimmt, welches Dossier zuerst zugeordnet war. */
  function link(dossierId: string, day: number, session = sessionId): void {
    new SessionDossierRepository(db).assign(session, dossierId, `2026-01-0${day}T00:00:00.000Z`)
  }

  function expectOk(result: SpeakerResult): { view: SpeakerView } {
    if (!result.ok) throw new Error(result.reason)
    return { view: result.view }
  }

  const tryAssign = (
    speakerKey: string,
    target: SpeakerTarget,
    dossierId: string | null = anna,
    speakerKeys: string[] = ['A', 'B']
  ): SpeakerResult => service.assign({ sessionId, dossierId, speakerKey, speakerKeys, target })

  const assign = (...args: Parameters<typeof tryAssign>): { view: SpeakerView } =>
    expectOk(tryAssign(...args))

  const trySwap = (dossierId = anna): SpeakerResult =>
    service.swap({ sessionId, dossierId, speakerKeys: ['A', 'B'] })

  const swap = (dossierId = anna): { view: SpeakerView } => expectOk(trySwap(dossierId))

  const tables = (): unknown => [
    db.prepare('SELECT * FROM session_speakers').all(),
    db.prepare('SELECT * FROM session_therapists').all()
  ]

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    service = new SessionSpeakerService(db)
    people = new DossierPeopleService(db)
    anna = createDossier('Anna')
    ben = createDossier('Ben')
    owner = people.list(anna)[0].id
    benOwner = people.list(ben)[0].id
    sessionId = createSession()
    link(anna, 1)
    events.sessions = 0
    events.dossiers = 0
  })

  afterEach(() => {
    db.close()
  })

  describe('completing the second speaker', () => {
    it('completes the second speaker', () => {
      const r = assign('A', SELF)
      expect(r.view).toEqual({
        dossierId: anna,
        dossierCount: 1,
        speakers: {
          A: { name: 'Therapeut:in 1', source: 'user', personId: null },
          B: { name: 'Klient:in 1', source: 'system', personId: owner }
        }
      })
    })

    it('completes the user when Klient:in 1 is chosen', () => {
      expect(assign('B', person(owner)).view.speakers).toMatchObject({
        A: { name: 'Therapeut:in 1', source: 'system' },
        B: { name: 'Klient:in 1', source: 'user' }
      })
    })

    it('follows a correction', () => {
      assign('A', SELF)
      expect(n(assign('A', person(owner)).view)).toEqual({
        A: 'Klient:in 1',
        B: 'Therapeut:in 1'
      })
      expect(n(assign('A', SELF).view)).toEqual({ A: 'Therapeut:in 1', B: 'Klient:in 1' })
    })

    it('takes its own completion back', () => {
      assign('A', SELF)
      expect(assign('A', NONE).view.speakers).toEqual({})
      assign('A', person(owner))
      expect(assign('A', NONE).view.speakers).toEqual({})
    })

    it('counts a repeated key once', () => {
      expect(n(assign('A', SELF, anna, ['A', 'B', 'A']).view)).toEqual({
        A: 'Therapeut:in 1',
        B: 'Klient:in 1'
      })
    })

    it('does not complete when the dossier has another person', () => {
      const partner = addPerson(anna, 'Partner:in')
      expect(n(assign('A', SELF).view)).toEqual({ A: 'Therapeut:in 1' })
      expect(n(assign('A', person(owner)).view)).toEqual({ A: 'Klient:in 1' })
      expect(n(assign('A', person(partner)).view)).toEqual({ A: 'Partner:in 1' })
    })

    it('does not complete with one or three speakers', () => {
      expect(n(assign('A', SELF, anna, ['A', 'B', 'C']).view)).toEqual({ A: 'Therapeut:in 1' })
      expect(n(assign('A', person(owner), anna, ['A']).view)).toEqual({ A: 'Klient:in 1' })
    })

    it('does not complete without a dossier', () => {
      expect(assign('A', SELF, null).view.speakers).toEqual({
        A: { name: 'Therapeut:in 1', source: 'user', personId: null }
      })
    })

    it('never overrides a choice of the user', () => {
      assign('B', SELF)
      expect(n(assign('A', SELF).view)).toEqual({ A: 'Therapeut:in 1', B: 'Therapeut:in 1' })

      assign('B', person(owner))
      assign('A', NONE)
      const { view } = assign('A', person(owner))
      expect(n(view)).toEqual({ A: 'Klient:in 1', B: 'Klient:in 1' })
      expect(view.speakers.B.source).toBe('user')
    })

    it('does not make a speaker the user whom the user named in another dossier', () => {
      link(ben, 2)
      assign('B', person(addPerson(ben, 'Partner:in')), ben)
      expect(n(assign('A', person(owner)).view)).toEqual({ A: 'Klient:in 1' })
      expect(n(service.view(sessionId, ben))).toEqual({ B: 'Partner:in 1' })
    })

    it('completes per dossier even when the user named the other elsewhere', () => {
      link(ben, 2)
      assign('B', person(addPerson(ben, 'Partner:in')), ben)
      expect(n(assign('A', SELF).view)).toEqual({ A: 'Therapeut:in 1', B: 'Klient:in 1' })
    })

    it('writes nothing on a later dossier assignment or another point of view', () => {
      assign('A', SELF, null)
      const before = tables()
      link(ben, 2)
      expect(n(service.view(sessionId, ben))).toEqual({ A: 'Therapeut:in 1' })
      expect(n(service.view(sessionId, anna))).toEqual({ A: 'Therapeut:in 1' })
      expect(tables()).toEqual(before)
    })
  })

  describe('several dossiers', () => {
    beforeEach(() => link(ben, 2))

    it('self removes the people of this speaker in all dossiers, a person removes self', () => {
      assign('A', person(addPerson(anna, 'Mutter')))
      const vater = addPerson(ben, 'Vater')
      assign('A', person(vater), ben)
      assign('A', SELF)
      expect(n(service.view(sessionId, anna))).toEqual({ A: 'Therapeut:in 1' })
      expect(n(service.view(sessionId, ben))).toEqual({ A: 'Therapeut:in 1' })

      assign('A', person(vater), ben)
      expect(n(service.view(sessionId, anna))).toEqual({})
      expect(n(service.view(sessionId, ben))).toEqual({ A: 'Vater 1' })
    })

    it('names the same speaker differently per dossier', () => {
      assign('B', person(owner))
      assign('B', person(addPerson(ben, 'Partner:in')), ben)
      expect(n(service.view(sessionId, anna)).B).toBe('Klient:in 1')
      expect(n(service.view(sessionId, ben)).B).toBe('Partner:in 1')
    })

    it('keeps the completed user while Klient:in 1 stands in another dossier', () => {
      assign('A', person(owner))
      assign('A', person(addPerson(ben, 'Partner:in')), ben)
      expect(service.view(sessionId, ben).speakers).toMatchObject({
        A: { name: 'Partner:in 1' },
        B: { name: 'Therapeut:in 1', source: 'system' }
      })
      expect(n(assign('A', NONE).view)).toEqual({})
    })

    it('takes completed people back in all dossiers', () => {
      assign('A', SELF)
      assign('A', SELF, ben)
      expect(n(service.view(sessionId, ben)).B).toBe('Klient:in 1')
      assign('A', NONE)
      expect(n(service.view(sessionId, anna))).toEqual({})
      expect(n(service.view(sessionId, ben))).toEqual({})
    })

    it('none removes the person only in this dossier', () => {
      assign('B', person(owner), anna, ['A', 'B', 'C'])
      assign('B', person(benOwner), ben, ['A', 'B', 'C'])
      expect(n(assign('B', NONE).view)).toEqual({})
      expect(n(service.view(sessionId, ben))).toEqual({ B: 'Klient:in 1' })
      assign('B', NONE, null)
      expect(n(service.view(sessionId, ben))).toEqual({ B: 'Klient:in 1' })
    })

    it('swaps the people of every dossier', () => {
      assign('A', SELF)
      assign('B', person(addPerson(ben, 'Partner:in')), ben)
      expect(n(swap().view)).toEqual({ A: 'Klient:in 1', B: 'Therapeut:in 1' })
      expect(service.view(sessionId, ben).speakers).toMatchObject({
        A: { name: 'Partner:in 1', source: 'user' },
        B: { name: 'Therapeut:in 1', source: 'user' }
      })
    })
  })

  describe('swap', () => {
    it('swaps and marks both as chosen by the user', () => {
      assign('A', SELF)
      const { view } = swap()
      expect(n(view)).toEqual({ A: 'Klient:in 1', B: 'Therapeut:in 1' })
      expect([view.speakers.A.source, view.speakers.B.source]).toEqual(['user', 'user'])
      expect(n(swap().view)).toEqual({ A: 'Therapeut:in 1', B: 'Klient:in 1' })
    })

    it('needs the user on one side and a person of this dossier on the other', () => {
      const expectRejected = (dossierId = anna): void => {
        const before = tables()
        expect(trySwap(dossierId)).toEqual({ ok: false, reason: 'not-found' })
        expect(tables()).toEqual(before)
      }
      expectRejected()
      assign('A', SELF, null)
      expectRejected()
      assign('B', SELF)
      expectRejected()
      assign('A', person(owner))
      link(ben, 2)
      expectRejected(ben)
      assign('B', person(owner))
      expectRejected()
    })
  })

  describe('view', () => {
    it('falls back to the dossier assigned first, then to the smaller id', () => {
      const third = createDossier('Cora')
      const session = createSession()
      link(third, 3, session)
      link(ben, 2, session)
      expect(service.view(session)).toMatchObject({ dossierId: ben, dossierCount: 2 })
      expect(service.view(session, third).dossierId).toBe(third)
      expect(service.view(session, anna).dossierId).toBe(ben)
      link(anna, 2, session)
      expect(service.view(session).dossierId).toBe([anna, ben].sort()[0])
    })

    it('falls back once the dossier is unassigned; self stays', () => {
      link(ben, 2)
      assign('A', SELF, ben)
      new SessionDossierService(db).unassign(sessionId, ben)
      expect(service.view(sessionId, ben)).toMatchObject({ dossierId: anna, dossierCount: 1 })
      expect(n(service.view(sessionId, ben))).toEqual({ A: 'Therapeut:in 1' })
    })

    it('is empty without a dossier and for a missing session', () => {
      const empty = { dossierId: null, dossierCount: 0, speakers: {} }
      expect(service.view(createSession(), anna)).toEqual(empty)
      expect(service.view('missing')).toEqual(empty)
    })

    it('allows two speakers to be the same person and follows a role change', () => {
      const mutter = addPerson(anna, 'Mutter')
      assign('A', person(mutter))
      expect(n(assign('C', person(mutter), anna, ['A', 'B', 'C']).view)).toEqual({
        A: 'Mutter 1',
        C: 'Mutter 1'
      })
      people.changeRole(mutter, 'Vater')
      expect(n(service.view(sessionId))).toEqual({ A: 'Vater 1', C: 'Vater 1' })
    })
  })

  it('names several sessions, each from the given or its first dossier', () => {
    const second = createSession()
    link(ben, 1, second)
    assign('A', SELF)
    expectOk(
      service.assign({
        sessionId: second,
        dossierId: ben,
        speakerKey: 'A',
        speakerKeys: ['A'],
        target: person(benOwner)
      })
    )
    expect(service.names([sessionId, second, 'missing'], anna)).toEqual({
      [sessionId]: { A: 'Therapeut:in 1', B: 'Klient:in 1' },
      [second]: { A: 'Klient:in 1' },
      missing: {}
    })
    expect(service.names([])).toEqual({})
  })

  describe('new person', () => {
    const newPerson = (role: string): SpeakerTarget => ({ kind: 'newPerson', role })

    it('adds the person and assigns it with one report', () => {
      const { view } = assign('B', newPerson(' stiefvater '))
      expect(n(view)).toEqual({ B: 'stiefvater 1' })
      expect(view.speakers.B).toMatchObject({ source: 'user', personId: people.list(anna)[1].id })
      expect(people.list(anna)).toHaveLength(2)
      expect(events).toEqual({ sessions: 1, dossiers: 1 })
    })

    it('does not complete the other speaker and withdraws a completion', () => {
      expect(n(assign('A', newPerson('Klient:in')).view)).toEqual({ A: 'Klient:in 2' })
      link(ben, 2)
      assign('A', SELF, ben)
      expect(n(service.view(sessionId, ben))).toEqual({ A: 'Therapeut:in 1', B: 'Klient:in 1' })
      expect(n(assign('A', newPerson('Mutter'), ben).view)).toEqual({ A: 'Mutter 1' })
    })

    it('rejects an invalid role without changing anything', () => {
      const before = tables()
      expect(tryAssign('A', newPerson('[x]'))).toEqual({ ok: false, reason: 'invalid-role' })
      expect(tables()).toEqual(before)
      expect(people.list(anna)).toHaveLength(1)
      expect(events).toEqual({ sessions: 0, dossiers: 0 })
    })

    it('leaves no person and uses up no number when it cannot be assigned', () => {
      const failed = { ok: false, reason: 'not-found' }
      expect(tryAssign('A', newPerson('Mutter'), ben)).toEqual(failed)
      expect(tryAssign('A', newPerson('Mutter'), null)).toEqual(failed)
      // Scheitert erst beim Zuordnen, nach dem Anlegen
      expect(() => tryAssign('k'.repeat(21), newPerson('Mutter'))).toThrow()
      expect(people.list(anna)).toHaveLength(1)
      expect(people.list(ben)).toHaveLength(1)
      expect(events).toEqual({ sessions: 0, dossiers: 0 })
      expect(n(assign('A', newPerson('Mutter')).view)).toEqual({ A: 'Mutter 1' })
    })
  })

  describe('not-found leaves everything unchanged', () => {
    function expectNotFound(run: () => SpeakerResult): void {
      const before = tables()
      events.sessions = 0
      events.dossiers = 0
      expect(run()).toEqual({ ok: false, reason: 'not-found' })
      expect(tables()).toEqual(before)
      expect(events).toEqual({ sessions: 0, dossiers: 0 })
    }

    it('dossier unassigned while choosing', () => {
      link(ben, 2)
      assign('A', SELF)
      new SessionDossierService(db).unassign(sessionId, anna)
      expectNotFound(() => tryAssign('A', person(owner)))
      expectNotFound(() => tryAssign('A', NONE))
      expectNotFound(() => tryAssign('B', SELF))
      expectNotFound(() => trySwap())
    })

    it('person unknown, of another dossier or without a dossier', () => {
      link(ben, 2)
      assign('A', SELF)
      expectNotFound(() => tryAssign('A', person('missing')))
      expectNotFound(() => tryAssign('A', person(benOwner)))
      expectNotFound(() => tryAssign('A', person(owner), null))
    })

    it('session missing or being deleted', () => {
      assign('A', SELF)
      const input = { dossierId: null, speakerKey: 'A', speakerKeys: ['A'], target: SELF }
      expectNotFound(() => service.assign({ ...input, sessionId: 'missing' }))
      new SessionRepository(db).markDeleting(sessionId)
      expectNotFound(() => tryAssign('A', NONE))
      expectNotFound(() => tryAssign('A', NONE, null))
      expectNotFound(() => trySwap())
    })
  })

  it('reports each change once and nothing without a change', () => {
    assign('A', SELF)
    expect(events).toEqual({ sessions: 1, dossiers: 1 })
    swap()
    expect(events).toEqual({ sessions: 2, dossiers: 2 })
    assign('A', person(owner))
    assign('C', NONE)
    expect(events).toEqual({ sessions: 2, dossiers: 2 })
  })

  it('touches neither the session row nor the transcript file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'session-speakers-test-'))
    try {
      const path = join(dir, 'transcript.json')
      writeFileSync(path, '{"type":"doc","content":[]}')
      new SessionRepository(db).update(sessionId, { anonymizedPath: path, summary: 'Text' })
      const read = (): unknown => [
        db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId),
        readFileSync(path, 'utf-8')
      ]
      const before = read()
      assign('A', SELF)
      swap()
      assign('A', NONE)
      assign('B', person(owner))
      expect(read()).toEqual(before)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
