import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { SessionRepository } from '../repositories/SessionRepository'
import type { EntityMap } from '../../../shared/types'
import { applyTestSchema } from './test-utils'

describe('SessionRepository', () => {
  let db: Database.Database
  let repo: SessionRepository

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    repo = new SessionRepository(db)
  })

  afterEach(() => {
    db.close()
  })

  describe('create', () => {
    it('creates an audio session with default status', () => {
      const session = repo.create({ title: 'Sitzung 14.02.2026 09:00', type: 'audio' })

      expect(session.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
      expect(session.title).toBe('Sitzung 14.02.2026 09:00')
      expect(session.type).toBe('audio')
      expect(session.status).toBe('recording')
      expect(session.audioPath).toBeNull()
      expect(session.transcriptPath).toBeNull()
      expect(session.anonymizedPath).toBeNull()
      expect(session.pdfPath).toBeNull()
      expect(session.entityMap).toBeNull()
      expect(session.errorMessage).toBeNull()
      expect(session.createdAt).toBeTruthy()
      expect(session.updatedAt).toBeTruthy()
    })

    it('creates a pdf session with queued status', () => {
      const session = repo.create({
        title: 'Arztbericht',
        type: 'pdf',
        pdfPath: '/path/to/report.pdf'
      })

      expect(session.type).toBe('pdf')
      expect(session.status).toBe('queued')
      expect(session.pdfPath).toBe('/path/to/report.pdf')
    })

    it('allows overriding the default status', () => {
      const session = repo.create({
        title: 'Test',
        type: 'audio',
        status: 'review'
      })

      expect(session.status).toBe('review')
    })

    it('stores audio path when provided', () => {
      const session = repo.create({
        title: 'Test',
        type: 'audio',
        audioPath: '/audio/test.wav'
      })

      expect(session.audioPath).toBe('/audio/test.wav')
    })
  })

  describe('findById', () => {
    it('returns the session when found', () => {
      const created = repo.create({ title: 'Find Me', type: 'audio' })
      const found = repo.findById(created.id)

      expect(found).toEqual(created)
    })

    it('returns null for non-existent id', () => {
      expect(repo.findById('non-existent')).toBeNull()
    })

    it('handles corrupted entity_map JSON gracefully', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      db.prepare('UPDATE sessions SET entity_map = ? WHERE id = ?').run('{invalid json', session.id)

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const retrieved = repo.findById(session.id)

      expect(retrieved?.entityMap).toBeNull()
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining(`Corrupted entity_map in session ${session.id}`)
      )
      consoleSpy.mockRestore()
    })
  })

  describe('findAll', () => {
    it('returns empty array when no sessions exist', () => {
      expect(repo.findAll()).toEqual([])
    })

    it('returns sessions ordered by created_at descending', () => {
      const s1 = repo.create({ title: 'First', type: 'audio' })
      const s2 = repo.create({ title: 'Second', type: 'pdf' })

      const all = repo.findAll()

      expect(all).toHaveLength(2)
      // Second created last, so appears first (DESC order)
      expect(all[0].id).toBe(s2.id)
      expect(all[1].id).toBe(s1.id)
    })

    it('is a list projection — entityMap and processedWithModels stay null', () => {
      // Kein Consumer der Liste (Dashboard, Queue-Positionen, Recovery,
      // Quelldatei-Bereinigung) liest diese Blobs; der JSON-Parse pro Row + der
      // IPC-Payload skalierten mit der Library-Größe. Detail-Reads
      // (findById via review:load) liefern sie weiterhin.
      const session = repo.create({ title: 'T', type: 'audio' })
      repo.update(session.id, {
        entityMap: {
          e1: { original: 'Meier', placeholder: '[PERSON 1]', type: 'PERSON', source: 'ner' }
        }
      })

      expect(repo.findById(session.id)?.entityMap?.e1?.original).toBe('Meier')
      expect(repo.findAll()[0].entityMap).toBeNull()
    })
  })

  describe('title_replaced (#261 PC 2)', () => {
    const replaced = (id: string): unknown =>
      db.prepare('SELECT title_replaced FROM sessions WHERE id = ?').pluck().get(id)

    it('erst ein anderer Titel zählt, nicht Leerraum oder Unicode-Form', () => {
      const { id } = repo.create({ title: 'Bericht Mu\u0308ller', type: 'pdf' })
      expect(replaced(id)).toBe(0)
      repo.update(id, { title: '  Bericht M\u00fcller ' })
      expect(replaced(id)).toBe(0)
      repo.update(id, { title: 'Austritt' })
      expect(replaced(id)).toBe(1)
      repo.update(id, { title: 'Austritt' })
      expect(replaced(id)).toBe(1)
    })
  })

  describe('update', () => {
    it('updates the title', () => {
      const session = repo.create({ title: 'Old Title', type: 'audio' })
      const updated = repo.update(session.id, { title: 'New Title' })

      expect(updated?.title).toBe('New Title')
    })

    it('updates the status', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      const updated = repo.update(session.id, { status: 'processing' })

      expect(updated?.status).toBe('processing')
    })

    it('updates updated_at timestamp', async () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      await new Promise((r) => setTimeout(r, 5))
      const updated = repo.update(session.id, { title: 'Changed' })

      expect(updated?.updatedAt).not.toBe(session.updatedAt)
    })

    it('serializes and deserializes entity_map as JSON', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })

      const entityMap: EntityMap = {
        'person-1': {
          original: 'Dr. Müller',
          placeholder: '[PERSON 1]',
          type: 'PERSON',
          source: 'ner'
        },
        'ort-1': {
          original: 'Zürich',
          placeholder: '[ORT 1]',
          type: 'ORT',
          source: 'blocklist'
        }
      }

      const updated = repo.update(session.id, { entityMap })

      expect(updated?.entityMap).toEqual(entityMap)
      expect(updated?.entityMap?.['person-1']?.original).toBe('Dr. Müller')
      expect(updated?.entityMap?.['ort-1']?.source).toBe('blocklist')
    })

    it('clears entity_map when set to null', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      repo.update(session.id, {
        entityMap: {
          'p-1': { original: 'X', placeholder: '[PERSON 1]', type: 'PERSON', source: 'ner' }
        }
      })
      const cleared = repo.update(session.id, { entityMap: null })

      expect(cleared?.entityMap).toBeNull()
    })

    it('returns null for non-existent session', () => {
      expect(repo.update('non-existent', { title: 'X' })).toBeNull()
    })

    it('returns session unchanged when no fields provided', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      const updated = repo.update(session.id, {})

      expect(updated?.title).toBe('Test')
    })

    it('updates multiple fields at once', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      const updated = repo.update(session.id, {
        status: 'review',
        transcriptPath: '/transcripts/test.json',
        anonymizedPath: '/anonymized/test.json'
      })

      expect(updated?.status).toBe('review')
      expect(updated?.transcriptPath).toBe('/transcripts/test.json')
      expect(updated?.anonymizedPath).toBe('/anonymized/test.json')
    })

    it('sets error message', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })
      const updated = repo.update(session.id, {
        status: 'error',
        errorMessage: 'Audiodatei ist beschädigt'
      })

      expect(updated?.status).toBe('error')
      expect(updated?.errorMessage).toBe('Audiodatei ist beschädigt')
    })
  })

  describe('delete', () => {
    it('deletes an existing session', () => {
      const session = repo.create({ title: 'Delete Me', type: 'audio' })

      expect(repo.delete(session.id)).toBe(true)
      expect(repo.findById(session.id)).toBeNull()
    })

    it('returns false for non-existent session', () => {
      expect(repo.delete('non-existent')).toBe(false)
    })

    it('cascades deletion to task_queue entries', () => {
      const session = repo.create({ title: 'Test', type: 'audio' })

      db.prepare(
        `INSERT INTO task_queue (id, session_id, type, status)
         VALUES (?, ?, 'transcription', 'pending')`
      ).run('task-1', session.id)

      repo.delete(session.id)

      const tasks = db.prepare('SELECT * FROM task_queue WHERE session_id = ?').all(session.id)
      expect(tasks).toHaveLength(0)
    })
  })

  describe('findReadyForSourceFileDeletion', () => {
    it('finds review sessions with source file and review_at older than 24h', () => {
      const oldReviewAt = new Date()
      oldReviewAt.setHours(oldReviewAt.getHours() - 25)

      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'ready',
        'Ready',
        'audio',
        'review',
        '/audio/ready.wav',
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString()
      )

      const sessions = repo.findReadyForSourceFileDeletion()

      expect(sessions).toHaveLength(1)
      expect(sessions[0].id).toBe('ready')
    })

    it('skips review sessions where 24h have not passed', () => {
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'not-ready',
        'Not Ready',
        'audio',
        'review',
        '/audio/not-ready.wav',
        new Date().toISOString(),
        new Date().toISOString(),
        new Date().toISOString()
      )

      expect(repo.findReadyForSourceFileDeletion()).toHaveLength(0)
    })

    it('skips review sessions where source file is already null', () => {
      const oldReviewAt = new Date()
      oldReviewAt.setHours(oldReviewAt.getHours() - 25)

      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'already-cleaned',
        'Already Cleaned',
        'audio',
        'review',
        null,
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString()
      )

      expect(repo.findReadyForSourceFileDeletion()).toHaveLength(0)
    })

    it('skips sessions with review_at = null', () => {
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'no-review-at',
        'No ReviewAt',
        'audio',
        'review',
        '/audio/no-review-at.wav',
        null,
        new Date().toISOString(),
        new Date().toISOString()
      )

      expect(repo.findReadyForSourceFileDeletion()).toHaveLength(0)
    })

    it('skips non-review sessions', () => {
      const oldReviewAt = new Date()
      oldReviewAt.setHours(oldReviewAt.getHours() - 25)

      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'error-session',
        'Error Session',
        'audio',
        'error',
        '/audio/error.wav',
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString()
      )

      expect(repo.findReadyForSourceFileDeletion()).toHaveLength(0)
    })
  })

  describe('deletion mark (Issue #202)', () => {
    it('hides a marked session from findById, findAll and source-file cleanup', () => {
      const oldReviewAt = new Date()
      oldReviewAt.setHours(oldReviewAt.getHours() - 25)
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, audio_path, review_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        'marked',
        'Marked',
        'audio',
        'review',
        '/audio/marked.wav',
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString(),
        oldReviewAt.toISOString()
      )
      const kept = repo.create({ title: 'Kept', type: 'audio' })

      expect(repo.markDeleting('marked')).toBe(true)

      expect(repo.findById('marked')).toBeNull()
      expect(repo.findAll().map((s) => s.id)).toEqual([kept.id])
      expect(repo.findReadyForSourceFileDeletion()).toEqual([])
      expect(repo.update('marked', { title: 'Executor write' })).toBeNull()
      expect(repo.findByIdIncludingDeleting('marked')?.title).toBe('Marked')
      expect(repo.findMarkedForDeletion().map((s) => s.id)).toEqual(['marked'])
      expect(repo.findAllIds().sort()).toEqual(['marked', kept.id].sort())
    })

    it('keeps the first mark when a deletion is repeated', () => {
      const session = repo.create({ title: 'Twice', type: 'audio' })
      repo.markDeleting(session.id)
      const first = db.prepare('SELECT deleting_at FROM sessions WHERE id = ?').get(session.id) as {
        deleting_at: string
      }
      repo.markDeleting(session.id)
      const second = db
        .prepare('SELECT deleting_at FROM sessions WHERE id = ?')
        .get(session.id) as { deleting_at: string }
      expect(second.deleting_at).toBe(first.deleting_at)
    })

    it('scrubs title, summary, entity map and error of a marked row only', () => {
      const marked = repo.create({ title: 'Hans Muster', type: 'audio' })
      const other = repo.create({ title: 'Andere', type: 'audio' })
      for (const id of [marked.id, other.id]) {
        repo.update(id, {
          summary: 'Zusammenfassung',
          entityMap: {
            'e-1': { original: 'Hans', placeholder: '[PERSON 1]', type: 'PERSON', source: 'ner' }
          } as EntityMap,
          errorMessage: 'Fehler',
          audioPath: `/audio/${id}.wav`
        })
      }
      repo.markDeleting(marked.id)

      repo.scrubMarkedContent(marked.id)
      repo.scrubMarkedContent(other.id)

      const scrubbed = repo.findByIdIncludingDeleting(marked.id)!
      expect(scrubbed.title).toBe('')
      expect(scrubbed.summary).toBeNull()
      expect(scrubbed.entityMap).toBeNull()
      expect(scrubbed.errorMessage).toBeNull()
      // Paths stay: the next start needs them to remove the files
      expect(scrubbed.audioPath).toBe(`/audio/${marked.id}.wav`)
      expect(repo.findById(other.id)?.title).toBe('Andere')
      expect(repo.findById(other.id)?.summary).toBe('Zusammenfassung')
    })

    it('scrubs the speaker assignments of a marked row only', () => {
      db.exec(`INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
                 created_at, updated_at)
               VALUES ('d1', 'Anna', 'Meier', 'anna', 'meier', 'x', 'x');
               INSERT INTO dossier_people (id, dossier_id, role, number, is_owner, created_at)
               VALUES ('p1', 'd1', 'Klient:in', 1, 1, 'x');`)
      const marked = repo.create({ title: 'Markiert', type: 'audio' })
      const other = repo.create({ title: 'Andere', type: 'audio' })
      for (const { id } of [marked, other]) {
        db.prepare("INSERT INTO session_dossiers VALUES (?, 'd1', 'x')").run(id)
        db.prepare("INSERT INTO session_speakers VALUES (?, 'd1', 'A', 'p1', 'user')").run(id)
        db.prepare("INSERT INTO session_therapists VALUES (?, 'B', 'user')").run(id)
      }
      repo.markDeleting(marked.id)

      repo.scrubMarkedContent(marked.id)
      repo.scrubMarkedContent(other.id)

      for (const table of ['session_speakers', 'session_therapists']) {
        expect(db.prepare(`SELECT session_id FROM ${table}`).all()).toEqual([
          { session_id: other.id }
        ])
      }
    })

    it('keeps sessions of any age — there is no age-based query any more', () => {
      const oldDate = new Date()
      oldDate.setDate(oldDate.getDate() - 400)
      db.prepare(
        `INSERT INTO sessions (id, title, type, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run('ancient', 'Alt', 'pdf', 'error', oldDate.toISOString(), oldDate.toISOString())

      expect(repo.findAll().map((s) => s.id)).toContain('ancient')
      expect(repo.findById('ancient')).not.toBeNull()
    })
  })

  // Epic #192 — die Listen-Projektion liefert das Dokumentdatum (Migration 020)
  describe('documentDate', () => {
    it('ist ohne Wert null, in Liste und Einzelabfrage', () => {
      const session = repo.create({ title: 'Arztbericht', type: 'pdf' })
      expect(session.documentDate).toBeNull()
      expect(repo.findAll()[0].documentDate).toBeNull()
    })

    it('liest document_date in findAll und findById', () => {
      const session = repo.create({ title: 'Arztbericht', type: 'pdf' })
      db.prepare("UPDATE sessions SET document_date = '2026-02-01' WHERE id = ?").run(session.id)
      expect(repo.findAll()[0].documentDate).toBe('2026-02-01')
      expect(repo.findById(session.id)?.documentDate).toBe('2026-02-01')
    })
  })
})
