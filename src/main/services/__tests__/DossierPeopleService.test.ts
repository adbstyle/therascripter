import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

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

import { DossierPeopleService } from '../DossierPeopleService'
import { DossierService } from '../DossierService'
import { SessionDossierService } from '../SessionDossierService'
import { SessionService } from '../SessionService'
import { SessionSpeakerRepository } from '../../db/repositories/SessionSpeakerRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import type { DossierPerson, PersonResult } from '../../../shared/types/Speakers'

describe('DossierPeopleService', () => {
  let db: Database.Database
  let service: DossierPeopleService
  let dossierId: string
  let otherDossierId: string

  function createDossier(lastName: string): string {
    const result = new DossierService(db).create({ firstName: 'Test', lastName })
    if (!result.ok) throw new Error(result.reason)
    return result.dossier.id
  }

  function expectOk(result: PersonResult): DossierPerson {
    if (!result.ok) throw new Error(result.reason)
    return result.person
  }

  const add = (role: string, dossier = dossierId): DossierPerson =>
    expectOk(service.add(dossier, role))
  const name = (p: DossierPerson): string => `${p.role} ${p.number}`
  const owner = (): DossierPerson => service.list(dossierId)[0]

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dossierId = createDossier('Eins')
    otherDossierId = createDossier('Zwei')
    service = new DossierPeopleService(db)
    events.sessions = 0
    events.dossiers = 0
  })

  afterEach(() => {
    db.close()
  })

  describe('numbers', () => {
    it('counts per role and dossier', () => {
      expect(name(add('Mutter'))).toBe('Mutter 1')
      expect(name(add('Mutter'))).toBe('Mutter 2')
      expect(name(add('Klient:in'))).toBe('Klient:in 2')
      expect(name(add('Therapeut:in'))).toBe('Therapeut:in 2')
      expect(name(add('Therapeut:in'))).toBe('Therapeut:in 3')
      expect(name(add('Mutter', otherDossierId))).toBe('Mutter 1')
    })

    it('never reuses a number after removal', () => {
      const p = add('Mutter')
      service.remove(p.id)
      expect(name(add('mutter '))).toBe('Mutter 2')
    })

    it('gives a person its former number back', () => {
      const p = add('Mutter')
      add('Mutter')
      expect(name(expectOk(service.changeRole(p.id, 'Partner:in')))).toBe('Partner:in 1')
      expect(name(add('Mutter'))).toBe('Mutter 3')
      expect(service.changeRole(p.id, 'Mutter')).toMatchObject({ ok: true, person: { number: 1 } })
    })

    it('starts at 2 when a person becomes Klient:in or Therapeut:in', () => {
      const p = add('Mutter')
      expect(name(expectOk(service.changeRole(p.id, 'Therapeut:in')))).toBe('Therapeut:in 2')
      expect(name(expectOk(service.changeRole(p.id, 'Klient:in')))).toBe('Klient:in 2')
    })
  })

  describe('spelling', () => {
    it('uses the spelling of a preset role', () => {
      expect(name(add('therapeut:in'))).toBe('Therapeut:in 2')
    })

    it('takes over the spelling of an existing person, also from another dossier', () => {
      add('Stiefvater', otherDossierId)
      expect(name(add('stiefvater'))).toBe('Stiefvater 1')
      expect(name(add(' STIEFVATER '))).toBe('Stiefvater 2')
      const p = add('Mutter')
      expect(name(expectOk(service.changeRole(p.id, 'stiefvater')))).toBe('Stiefvater 3')
    })

    it('counts a role with other spaces as the same role', () => {
      expect(name(add('Co Therapeut'))).toBe('Co Therapeut 1')
      expect(name(add('Co  Therapeut'))).toBe('Co Therapeut 2')
      expect(name(add('Co\u00A0Therapeut'))).toBe('Co Therapeut 3')
      expect(service.customRoles()).toEqual(['Co Therapeut'])
    })
  })

  describe('customRoles', () => {
    it('contains a role only while a person has it', () => {
      expect(service.customRoles()).toEqual([])
      const first = add('Stiefvater')
      const second = add('Stiefvater', otherDossierId)
      add('Mutter')
      expect(service.customRoles()).toEqual(['Stiefvater'])
      service.remove(first.id)
      expect(service.customRoles()).toEqual(['Stiefvater'])
      service.changeRole(second.id, 'Vater')
      expect(service.customRoles()).toEqual([])
    })

    it('sorts by German rules', () => {
      for (const role of ['Zimmernachbar', 'onkel', 'Ärztin', 'Beiständin']) add(role)
      expect(service.customRoles()).toEqual(['Ärztin', 'Beiständin', 'onkel', 'Zimmernachbar'])
    })
  })

  it('changes nothing when the same role is chosen again', () => {
    const p = add('Stiefvater')
    events.sessions = 0
    events.dossiers = 0
    expect(service.changeRole(p.id, ' stiefvater')).toEqual({ ok: true, person: p })
    expect(events).toEqual({ sessions: 0, dossiers: 0 })
    expect(name(add('Stiefvater'))).toBe('Stiefvater 2')
  })

  it('protects Klient:in 1', () => {
    const before = owner()
    expect(service.changeRole(before.id, 'Mutter')).toEqual({ ok: false, reason: 'owner' })
    expect(service.remove(before.id)).toEqual({ ok: false, reason: 'owner' })
    expect(service.list(dossierId)).toEqual([before])
    expect(events).toEqual({ sessions: 0, dossiers: 0 })
  })

  it('rejects invalid roles without changing anything', () => {
    const p = add('Mutter')
    events.sessions = 0
    events.dossiers = 0
    for (const role of ['[x]', '  ', 'Person', 'x'.repeat(41), 'Klient:in\u00AD']) {
      expect(service.add(dossierId, role)).toEqual({ ok: false, reason: 'invalid-role' })
      expect(service.changeRole(p.id, role)).toEqual({ ok: false, reason: 'invalid-role' })
    }
    expect(service.list(dossierId)).toEqual([owner(), p])
    expect(events).toEqual({ sessions: 0, dossiers: 0 })
  })

  it('reports unknown ids', () => {
    expect(service.add('missing', 'Mutter')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.changeRole('missing', 'Mutter')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.remove('missing')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.list('missing')).toEqual([])
    expect(events).toEqual({ sessions: 0, dossiers: 0 })
  })

  it('reports every change to both lists', () => {
    const p = add('Mutter')
    expect(events).toEqual({ sessions: 1, dossiers: 1 })
    service.changeRole(p.id, 'Vater')
    expect(events).toEqual({ sessions: 2, dossiers: 2 })
    expect(service.remove(p.id)).toEqual({ ok: true })
    expect(events).toEqual({ sessions: 3, dossiers: 3 })
    expect(service.list(dossierId)).toEqual([owner()])
  })

  it('keeps assignments on a role change, drops them on removal, leaves the session alone', () => {
    const sessionId = new SessionService(db).createSession('Sitzung', 'audio').id
    new SessionDossierService(db).assign(sessionId, dossierId)
    const p = add('Mutter')
    new SessionSpeakerRepository(db).setPerson(sessionId, dossierId, 'A', p.id, 'user')
    const readSession = (): unknown =>
      db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
    const before = readSession()

    expect(service.changeRole(p.id, 'Vater')).toMatchObject({ person: { sessionCount: 1 } })
    expect(service.remove(p.id)).toEqual({ ok: true })
    expect(db.prepare('SELECT * FROM session_speakers').all()).toEqual([])
    expect(readSession()).toEqual(before)
  })

  it('stores role keys only as salted hashes', () => {
    add('Stiefvater')
    add('Stiefvater', otherDossierId)
    const keys = db.prepare('SELECT role_key FROM dossier_role_counters').pluck().all() as string[]
    expect(new Set(keys).size).toBe(2)
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/)
  })
})
