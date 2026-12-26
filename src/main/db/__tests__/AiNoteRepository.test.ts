// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { AiNoteRepository } from '../repositories/AiNoteRepository'
import { SessionRepository } from '../repositories/SessionRepository'
import { DossierService } from '../../services/DossierService'
import { applyTestSchema } from './test-utils'

describe('AiNoteRepository', () => {
  let db: Database.Database
  let notes: AiNoteRepository
  let dossiers: [string, string]
  let sessions: [string, string]

  beforeEach(() => {
    vi.useFakeTimers()
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    notes = new AiNoteRepository(db)
    const service = new DossierService(db)
    const dossier = (firstName: string): string => {
      const created = service.create({ firstName, lastName: 'X' })
      if (!created.ok) throw new Error(created.reason)
      return created.dossier.id
    }
    dossiers = [dossier('A'), dossier('B')]
    const repository = new SessionRepository(db)
    sessions = [
      repository.create({ title: 'A', type: 'audio' }).id,
      repository.create({ title: 'B', type: 'pdf' }).id
    ]
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
  })

  function insert(day: number, text: string, sessionIds: string[], dossierIds: string[]): void {
    vi.setSystemTime(new Date(Date.UTC(2026, 0, day, 12)))
    notes.insert(text, sessionIds, dossierIds)
  }

  it('listet nur direkt Verknüpftes, neueste zuerst, mit der Zahl der Verknüpfungen', () => {
    insert(1, 'alt', [sessions[0]], [])
    insert(3, 'neu', [sessions[0], sessions[1]], [dossiers[0]])
    insert(2, 'fremd', [sessions[1]], [])

    expect(notes.list({ sessionId: sessions[0] })).toEqual([
      { id: expect.any(String), text: 'neu', createdAt: '2026-01-03T12:00:00.000Z', links: 3 },
      { id: expect.any(String), text: 'alt', createdAt: '2026-01-01T12:00:00.000Z', links: 1 }
    ])
    expect(notes.list({ dossierId: dossiers[0] }).map((note) => note.text)).toEqual(['neu'])
    expect(notes.list({ dossierId: dossiers[1] })).toEqual([])

    notes.delete(notes.list({ dossierId: dossiers[0] })[0].id)
    expect(notes.list({ sessionId: sessions[1] }).map((note) => note.text)).toEqual(['fremd'])
  })

  it('deletedWith zählt, was mit Dossier und exklusiven Sitzungen verschwindet', () => {
    expect(notes.deletedWith(dossiers[0], [sessions[0]])).toEqual({ ids: [], shared: 0 })
    insert(1, 'nur Dossier', [], [dossiers[0]])
    insert(2, 'exklusive Sitzung und Dossier', [sessions[0]], [dossiers[0]])
    insert(3, 'auch geteilte Sitzung', [sessions[0], sessions[1]], [])
    insert(4, 'auch anderes Dossier', [], [dossiers[0], dossiers[1]])
    insert(5, 'bleibt', [sessions[1]], [dossiers[1]])

    const scope = notes.deletedWith(dossiers[0], [sessions[0]])

    expect(scope.ids).toHaveLength(4)
    expect(scope.shared).toBe(2)
  })
})
