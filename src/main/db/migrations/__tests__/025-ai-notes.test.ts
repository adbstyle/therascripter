// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { AiNoteRepository } from '../../repositories/AiNoteRepository'
import { SessionRepository } from '../../repositories/SessionRepository'
import { SessionDossierRepository } from '../../repositories/SessionDossierRepository'
import { DossierService } from '../../../services/DossierService'
import { AiConnectionService } from '../../../ai/AiConnectionService'
import { applyTestSchema } from '../../__tests__/test-utils'

describe('Migration 025 — KI-Notizen', () => {
  let db: Database.Database
  let notes: AiNoteRepository
  let sessions: SessionRepository
  let dossier: string
  let session: string
  let other: string

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    notes = new AiNoteRepository(db)
    sessions = new SessionRepository(db)
    const created = new DossierService(db).create({ firstName: 'Anna', lastName: 'Meier' })
    if (!created.ok) throw new Error(created.reason)
    dossier = created.dossier.id
    session = sessions.create({ title: 'A', type: 'audio' }).id
    other = sessions.create({ title: 'B', type: 'audio' }).id
  })

  afterEach(() => db.close())

  const count = (table: string): number =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

  function expectNoNotes(): void {
    expect(count('ai_notes')).toBe(0)
    expect(count('ai_note_links')).toBe(0)
    expect(db.pragma('foreign_key_check')).toEqual([])
  }

  it('eine Markierung zum Löschen nimmt die Notiz mit allen Verknüpfungen mit', () => {
    notes.insert('x', [session, other], [dossier])
    expect(sessions.markDeleting(session)).toBe(true)
    expectNoNotes()
  })

  it.each([
    ['die Zeile der Sitzung', () => db.prepare('DELETE FROM sessions WHERE id = ?').run(session)],
    ['das Dossier', () => db.prepare('DELETE FROM dossiers WHERE id = ?').run(dossier)],
    [
      'beides in einer Transaktion',
      () =>
        db.transaction(() => {
          sessions.markDeleting(session)
          db.prepare('DELETE FROM dossiers WHERE id = ?').run(dossier)
        })()
    ]
  ])('mit %s verschwindet die Notiz ohne Waisen (PC 2)', (_name, remove) => {
    notes.insert('x', [session, other], [dossier])
    remove()
    expectNoNotes()
  })

  it('andere Notizen bleiben; Lösen und Löschen der Verbindung lassen sie stehen', () => {
    const assignments = new SessionDossierRepository(db)
    assignments.assign(session, dossier, new Date().toISOString())
    const connections = new AiConnectionService(db)
    expect(connections.accept('claude-desktop', 'Praxis', []).ok).toBe(true)
    notes.insert('bleibt', [session], [dossier])
    notes.insert('geht', [other], [])

    sessions.markDeleting(other)
    assignments.unassign(session, dossier)
    connections.remove('claude-desktop')

    expect(notes.list({ sessionId: session }).map((note) => note.text)).toEqual(['bleibt'])
    expect(count('ai_notes')).toBe(1)
    expect(count('ai_note_links')).toBe(2)
  })

  it('eine Verknüpfung nennt genau ein Ziel, der Text ist begrenzt', () => {
    notes.insert('x'.repeat(10_000), [session], [])
    expect(() => notes.insert('', [session], [])).toThrow(/CHECK/)
    expect(() => notes.insert('x'.repeat(10_001), [session], [])).toThrow(/CHECK/)
    const link = db.prepare(
      `INSERT INTO ai_note_links (note_id, session_id, dossier_id)
       SELECT id, ?, ? FROM ai_notes LIMIT 1`
    )
    expect(() => link.run(null, null)).toThrow(/CHECK/)
    expect(() => link.run(other, dossier)).toThrow(/CHECK/)
  })
})
