import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { DossierPeopleRepository } from '../repositories/DossierPeopleRepository'
import { SessionSpeakerRepository } from '../repositories/SessionSpeakerRepository'
import { applyTestSchema } from './test-utils'

describe('speaker repositories', () => {
  let db: Database.Database
  let people: DossierPeopleRepository
  let speakers: SessionSpeakerRepository

  function assign(sessionId: string, dossierId: string, assignedAt: string): void {
    db.prepare(
      'INSERT INTO session_dossiers (session_id, dossier_id, assigned_at) VALUES (?, ?, ?)'
    ).run(sessionId, dossierId, assignedAt)
  }

  function markDeleting(sessionId: string): void {
    db.prepare("UPDATE sessions SET deleting_at = 'x' WHERE id = ?").run(sessionId)
  }

  function ownerId(dossierId: string): string {
    return people.list(dossierId).find((p) => p.isOwner)!.id
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    people = new DossierPeopleRepository(db)
    speakers = new SessionSpeakerRepository(db)
    for (const id of ['d1', 'd2']) {
      db.prepare(
        `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
           created_at, updated_at, role_salt)
         VALUES (?, 'Anna', 'Meier', 'anna', 'meier', 'x', 'x', ?)`
      ).run(id, `salt-${id}`)
      people.insertOwner(id, '2026-01-02')
    }
    for (const id of ['s1', 's2']) {
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, created_at, updated_at)
         VALUES (?, 'Sitzung', 'audio', 'review', 'x', 'x')`
      ).run(id)
    }
    assign('s1', 'd2', '2026-01-01')
    assign('s1', 'd1', '2026-01-02')
    assign('s2', 'd1', '2026-01-01')
  })

  afterEach(() => {
    db.close()
  })

  describe('DossierPeopleRepository', () => {
    it('lists Klient:in 1 first, then by creation time and id', () => {
      const add = (id: string, number: number, createdAt: string): void =>
        people.insert({ id, dossierId: 'd1', role: 'Kind', number, createdAt })
      add('p-c', 1, '2026-01-03')
      add('p-b', 2, '2026-01-01')
      add('p-a', 3, '2026-01-03')

      const list = people.list('d1')
      expect(list.map((p) => p.id)).toEqual([ownerId('d1'), 'p-b', 'p-a', 'p-c'])
      expect(list[0]).toEqual({
        id: expect.any(String),
        dossierId: 'd1',
        role: 'Klient:in',
        number: 1,
        isOwner: true,
        sessionCount: 0
      })
      expect(people.list('missing')).toEqual([])
    })

    it('counts each session once and leaves out sessions being deleted', () => {
      const owner = ownerId('d1')
      speakers.setPerson('s1', 'd1', 'A', owner, 'user')
      speakers.setPerson('s1', 'd1', 'C', owner, 'user')
      speakers.setPerson('s2', 'd1', 'B', owner, 'user')
      expect(people.find(owner)?.sessionCount).toBe(2)
      expect(people.list('d1')[0].sessionCount).toBe(2)

      markDeleting('s2')
      expect(people.find(owner)?.sessionCount).toBe(1)
    })

    it('changes the role and deletes a person', () => {
      people.insert({ id: 'p1', dossierId: 'd1', role: 'Kind', number: 1, createdAt: 'x' })
      people.setRole('p1', 'Mutter', 2)
      expect(people.find('p1')).toMatchObject({ role: 'Mutter', number: 2, isOwner: false })
      people.delete('p1')
      expect(people.find('p1')).toBeNull()
    })

    it('keeps the counter per dossier and the number per person', () => {
      people.insert({ id: 'p1', dossierId: 'd1', role: 'Kind', number: 1, createdAt: 'x' })
      expect(people.lastNumber('d1', 'k')).toBe(0)
      people.setLastNumber('d1', 'k', 1)
      people.setLastNumber('d1', 'k', 2)
      expect(people.lastNumber('d1', 'k')).toBe(2)
      expect(people.lastNumber('d2', 'k')).toBe(0)

      expect(people.ownNumber('p1', 'k')).toBeNull()
      people.rememberNumber('p1', 'k', 1)
      people.rememberNumber('p1', 'k', 1)
      expect(people.ownNumber('p1', 'k')).toBe(1)
    })

    it('returns the salt of a dossier, null when it is missing', () => {
      expect(people.roleSalt('d1')).toBe('salt-d1')
      expect(people.roleSalt('missing')).toBeNull()
    })

    it('collects the distinct roles of all dossiers', () => {
      people.insert({ id: 'p1', dossierId: 'd1', role: 'Stiefvater', number: 1, createdAt: 'x' })
      people.insert({ id: 'p2', dossierId: 'd2', role: 'Stiefvater', number: 1, createdAt: 'x' })
      expect(people.allRoles()).toEqual(['Klient:in', 'Stiefvater'])
    })
  })

  describe('SessionSpeakerRepository', () => {
    it('orders dossiers by assignment, then id, and leaves out sessions being deleted', () => {
      expect(speakers.dossierIds(['s1', 's2'])).toEqual(
        new Map([
          ['s1', ['d2', 'd1']],
          ['s2', ['d1']]
        ])
      )
      db.prepare("UPDATE session_dossiers SET assigned_at = 'same'").run()
      expect(speakers.dossierIds(['s1']).get('s1')).toEqual(['d1', 'd2'])
      markDeleting('s1')
      expect(speakers.dossierIds(['s1'])).toEqual(new Map())
      expect(speakers.dossierIds([])).toEqual(new Map())
    })

    it('reads people and the user per session and overwrites an assignment', () => {
      people.insert({ id: 'p1', dossierId: 'd1', role: 'Kind', number: 1, createdAt: 'x' })
      speakers.setPerson('s1', 'd1', 'A', ownerId('d1'), 'system')
      speakers.setPerson('s1', 'd1', 'A', 'p1', 'user')
      speakers.setPerson('s1', 'd2', 'A', ownerId('d2'), 'system')
      speakers.setSelf('s1', 'B', 'system')
      speakers.setSelf('s1', 'B', 'user')

      expect(speakers.personRows(['s1', 's2'])).toEqual(
        new Map([
          [
            's1',
            [
              {
                dossierId: 'd1',
                speakerKey: 'A',
                personId: 'p1',
                role: 'Kind',
                number: 1,
                isOwner: false,
                source: 'user'
              },
              {
                dossierId: 'd2',
                speakerKey: 'A',
                personId: ownerId('d2'),
                role: 'Klient:in',
                number: 1,
                isOwner: true,
                source: 'system'
              }
            ]
          ]
        ])
      )
      expect(speakers.selfRows(['s1', 's2'])).toEqual(
        new Map([['s1', [{ speakerKey: 'B', source: 'user' }]]])
      )

      markDeleting('s1')
      expect(speakers.personRows(['s1'])).toEqual(new Map())
      expect(speakers.selfRows(['s1'])).toEqual(new Map())
    })

    it('clears a speaker in one dossier or in all, and the user', () => {
      const setBoth = (): void => {
        speakers.setPerson('s1', 'd1', 'A', ownerId('d1'), 'user')
        speakers.setPerson('s1', 'd2', 'A', ownerId('d2'), 'user')
      }
      setBoth()
      speakers.setPerson('s1', 'd1', 'B', ownerId('d1'), 'user')
      expect(speakers.clearPerson('s1', 'A', 'd1')).toBe(1)
      setBoth()
      expect(speakers.clearPerson('s1', 'A')).toBe(2)
      expect(speakers.personRows(['s1']).get('s1')).toMatchObject([{ speakerKey: 'B' }])

      speakers.setSelf('s1', 'C', 'user')
      expect(speakers.clearSelf('s1', 'C')).toBe(1)
      expect(speakers.clearSelf('s1', 'C')).toBe(0)
    })
  })
})
