// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

const events = vi.hoisted(() => ({ notes: [] as string[][], outdated: [] as string[][] }))
vi.mock('../ChangeEvents', () => ({
  notifyNotesChanged: (ids: string[] = []) => events.notes.push([...ids]),
  notifyDossiersChanged: () => {},
  notifyRecentChanged: () => {},
  notifyExportOutdated: (_kind: string, ids: string[]) => events.outdated.push([...ids])
}))
vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { NoteService } from '../NoteService'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { RecentRepository } from '../../db/repositories/RecentRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { runStartupMaintenance } from '../../db/maintenance'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { MAX_NOTE_CHARS } from '../../../shared/validation/note-schemas'

describe('NoteService (#265)', () => {
  let db: Database.Database
  let service: NoteService

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
         public_id, created_at, updated_at) VALUES ('d1', 'A', 'B', 'a', 'b', 'X', 't', 't')`
    ).run()
    service = new NoteService(db)
    events.notes.length = 0
  })

  afterEach(() => db.close())

  it('Titel: ersetzt die erste Zeile, lässt rev und unchecked, leer gilt wieder sie', () => {
    const note = service.create('d1')!
    expect(service.setTitle(note.id, '  Mein Titel  ')).toEqual({
      title: 'Mein Titel',
      titleSnapshot: null
    })
    expect(service.get(note.id)).toMatchObject({ rev: 1, unchecked: true, title: 'Mein Titel' })
    // Eine nur benannte Notiz ist nicht leer
    expect(service.discardIfEmpty(note.id)).toBe(false)
    service.save({ id: note.id, text: 'Verlauf\nZweite', baseRev: 1 })
    expect(service.listItem(note.id)).toMatchObject({
      titled: true,
      heading: 'Mein Titel',
      headingPseudo: 'Mein Titel',
      excerpt: 'Verlauf\nZweite'
    })
    service.setTitle(note.id, '')
    expect(service.listItem(note.id)).toMatchObject({
      titled: false,
      heading: 'Verlauf',
      excerpt: 'Zweite'
    })
    expect(service.setTitle('weg', 'x')).toBeNull()
  })

  it('Titel: ein Platzhalter darin zeigt im Klartext den Namen der Notiz', () => {
    const note = service.create()!
    service.save({
      id: note.id,
      baseRev: 1,
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'placeholderChip',
                attrs: {
                  entityId: 'p1',
                  type: 'PERSON',
                  number: 1,
                  source: 'manual',
                  original: 'Anna'
                }
              }
            ]
          }
        ]
      },
      entityMap: {
        p1: { original: 'Anna', placeholder: '[PERSON 1]', type: 'PERSON', source: 'manual' }
      }
    })
    service.setTitle(note.id, 'Gespräch [PERSON 1]')
    expect(service.listItem(note.id)).toMatchObject({
      heading: 'Gespräch Anna',
      headingPseudo: 'Gespräch [PERSON 1]'
    })
  })

  it('legt mit und ohne Patientendossier an und listet mit Überschrift und Auszug', () => {
    const free = service.create()!
    const assigned = service.create('d1')!
    expect(service.create('weg')).toBeNull()
    expect(free).toMatchObject({ text: '', rev: 1, dossiers: [] })
    service.save({ id: assigned.id, text: '\n Verlauf \nErste Sitzung', baseRev: 1 })

    expect(service.list('d1')).toEqual([
      expect.objectContaining({
        id: assigned.id,
        type: 'note',
        heading: 'Verlauf',
        excerpt: 'Erste Sitzung',
        wordCount: 3,
        anonymizationCount: 0,
        sortDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        dossiers: [expect.objectContaining({ id: 'd1' })]
      })
    ])
    expect(service.list().find((note) => note.id === free.id)!.heading).toBe('Leere Notiz')
  })

  it('speichert nur auf dem gesehenen Stand, ausser erzwungen', () => {
    const { id } = service.create()!
    expect(service.save({ id, text: 'eins', baseRev: 1 })).toEqual({ ok: true, rev: 2 })
    expect(service.save({ id, text: 'eins', baseRev: 1 })).toEqual({ ok: true, rev: 2 })
    expect(service.save({ id, text: 'zwei', baseRev: 1 })).toMatchObject({
      reason: 'conflict',
      note: { text: 'eins', rev: 2 }
    })
    expect(service.save({ id, text: 'zwei', baseRev: 1, force: true })).toEqual({
      ok: true,
      rev: 3
    })
    expect(service.save({ id: 'weg', text: 'x', baseRev: 1 })).toEqual({
      ok: false,
      reason: 'not-found'
    })
  })

  it('begrenzt den Text, ein längerer Bestand lässt sich kürzen', () => {
    const { id } = service.create()!
    const long = 'x'.repeat(MAX_NOTE_CHARS + 10)
    expect(service.save({ id, text: long, baseRev: 1 })).toEqual({ ok: false, reason: 'too-long' })
    new NoteRepository(db).updateContent(id, { text: long }, 'user')
    expect(service.save({ id, text: long.slice(1), baseRev: 2 })).toEqual({ ok: true, rev: 3 })
    // Speichern durch den User nimmt die kopierte Datei nicht weg
    expect(events.outdated).toEqual([])
  })

  it('verwirft nur nie beschriebene Notizen, auch beim Start', () => {
    const empty = service.create()!.id
    const emptied = service.create()!.id
    service.save({ id: emptied, text: 'x', baseRev: 1 })
    service.save({ id: emptied, text: '', baseRev: 2 })
    expect(service.discardIfEmpty(emptied)).toBe(false)
    expect(service.discardIfEmpty(empty)).toBe(true)
    expect(events.notes).toContainEqual([empty])

    const leftover = service.create()!.id
    runStartupMaintenance(db)
    expect(service.get(leftover)).toBeNull()
    expect(service.get(emptied)).not.toBeNull()
  })

  it('ordnet zu, löst und merkt beim Lösen die Einträge als Quelle', () => {
    const session = new SessionRepository(db).create({ title: 'S', type: 'audio' }).id
    db.prepare("INSERT INTO session_dossiers VALUES (?, 'd1', 't')").run(session)
    const { id } = service.create()!
    expect(service.assign(id, 'weg')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.assign(id, 'd1')).toEqual({ ok: true })
    expect(service.unassign(id, 'd1')).toEqual({ ok: true })
    expect(service.get(id)!.dossiers).toEqual([])
    expect(db.prepare('SELECT session_id, origin FROM note_sources').all()).toEqual([
      { session_id: session, origin: 0 }
    ])
    expect(service.countFromSession(session)).toBe(0)
  })

  it('löscht endgültig, auch aus «Zuletzt geöffnet»', () => {
    const { id } = service.create()!
    new RecentRepository(db).touch({ kind: 'note', id })
    new RecentRepository(db).touch({ kind: 'note', id })
    expect(new RecentRepository(db).list()).toEqual([expect.objectContaining({ noteId: id })])
    service.delete(id)
    expect(service.get(id)).toBeNull()
    expect(new RecentRepository(db).list()).toEqual([])
  })
})
