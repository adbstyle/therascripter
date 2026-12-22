import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Welcher Sprecher wer war, darf nach dem Aufheben, Ändern, Lösen oder Löschen
// in keiner Datei der App mehr stehen. Geprüft wird, was allein die Zeilen in
// session_speakers und session_therapists tragen (WITHOUT ROWID: die Spalten
// stehen hintereinander). Suche in den Rohbytes wie in
// SessionDossierService.secureDelete.test.ts.

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { initDatabase, getDatabase, closeDatabase } from '../../db/connection'
import { DossierPeopleService } from '../DossierPeopleService'
import { DossierService } from '../DossierService'
import { SessionDossierService } from '../SessionDossierService'
import { SessionService } from '../SessionService'
import { SessionSpeakerService } from '../SessionSpeakerService'
import type { SpeakerTarget } from '../../../shared/types/Speakers'

/** Eindeutig, damit auch die Zeile ohne Dossier in den Rohbytes auffindbar ist. */
const KEY_SELF = 'QXSELF'
const KEY_PERSON = 'QXPERSON'

function fileContains(path: string, needle: string): boolean {
  if (!existsSync(path)) return false
  return readFileSync(path).includes(Buffer.from(needle, 'utf-8'))
}

describe('SessionSpeakerService — removed assignments leave no trace on disk', () => {
  let dbPath: string
  let service: SessionSpeakerService
  let sessionId: string
  let dossierId: string
  let ownerId: string
  let personRow: string
  let indexRow: string
  let selfRow: string

  const inDb = (needle: string): boolean => fileContains(dbPath, needle)
  const inWal = (needle: string): boolean => fileContains(`${dbPath}-wal`, needle)

  const assign = (speakerKey: string, target: SpeakerTarget): void => {
    const speakerKeys = [KEY_SELF, KEY_PERSON]
    const result = service.assign({ sessionId, dossierId, speakerKey, speakerKeys, target })
    expect(result.ok).toBe(true)
  }

  // Geprüft wird vor closeDatabase: das Schliessen checkpointet selbst
  function expectGone(...needles: string[]): void {
    for (const needle of needles) {
      expect(inDb(needle)).toBe(false)
      expect(inWal(needle)).toBe(false)
    }
  }

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'speakers-secure-delete-test-'))
    dbPath = join(home.path, 'therascript.db')
    initDatabase(dbPath)

    const db = getDatabase()
    const dossier = new DossierService(db).create({ firstName: 'Sprecher', lastName: 'Test' })
    if (!dossier.ok) throw new Error(dossier.reason)
    dossierId = dossier.dossier.id
    ownerId = new DossierPeopleService(db).list(dossierId)[0].id
    sessionId = new SessionService(db).createSession('Sitzung', 'audio').id
    new SessionDossierService(db).assign(sessionId, dossierId)
    service = new SessionSpeakerService(db)

    personRow = sessionId + dossierId + KEY_PERSON
    // Eintrag im Index idx_session_speakers_person
    indexRow = ownerId + dossierId + sessionId + KEY_PERSON
    // Mit `source`: Sitzungs-ID und Schlüssel stehen auch im Index nebeneinander
    selfRow = `${sessionId}${KEY_SELF}user`
  })

  afterEach(() => {
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  describe.each([
    ['in der Datenbankdatei (nach einem Checkpoint)', true],
    ['auch im WAL (noch kein Checkpoint)', false]
  ])('Zuordnung %s', (_label, checkpoint) => {
    beforeEach(() => {
      assign(KEY_SELF, { kind: 'self' })
      if (checkpoint) {
        getDatabase().pragma('wal_checkpoint(TRUNCATE)')
      } else {
        // Dieselben Zeilen nochmals in den WAL schreiben
        getDatabase().exec(
          `UPDATE session_speakers SET source = 'user'; UPDATE session_therapists SET source = 'system'`
        )
        getDatabase().exec(
          `UPDATE session_speakers SET source = 'system'; UPDATE session_therapists SET source = 'user'`
        )
      }
      // Vorbedingung: die Prüfung findet alles, solange sie bestehen
      const present = checkpoint ? inDb : inWal
      for (const needle of [personRow, selfRow]) expect(present(needle)).toBe(true)
      // `source` steht nicht im Index: das UPDATE oben schreibt ihn nicht in den WAL
      expect(inDb(indexRow)).toBe(true)
    })

    it('aufgehoben: beide Zeilen weg', () => {
      assign(KEY_SELF, { kind: 'none' })
      expectGone(personRow, indexRow, selfRow)
    })

    it('getauscht: die alten Zeilen weg', () => {
      const speakerKeys: [string, string] = [KEY_SELF, KEY_PERSON]
      expect(service.swap({ sessionId, dossierId, speakerKeys }).ok).toBe(true)
      expectGone(personRow, indexRow, selfRow)
    })

    it('andere Person gewählt: die frühere steht nicht mehr in der Zeile', () => {
      expect((checkpoint ? inDb : inWal)(personRow + ownerId)).toBe(true)
      const added = new DossierPeopleService(getDatabase()).add(dossierId, 'Mutter')
      if (!added.ok) throw new Error(added.reason)
      assign(KEY_PERSON, { kind: 'person', personId: added.person.id })
      expectGone(personRow + ownerId, indexRow)
      expect(inDb(personRow + added.person.id)).toBe(true)
    })

    it('Sitzung vom Dossier gelöst: Person weg, «Therapeut:in 1» bleibt', () => {
      expect(new SessionDossierService(getDatabase()).unassign(sessionId, dossierId).ok).toBe(true)
      expectGone(personRow, indexRow)
      expect(inDb(selfRow)).toBe(true)
    })

    it('Sitzung gelöscht: beide Zeilen weg', () => {
      expect(new SessionService(getDatabase()).deleteSession(sessionId)).toBe(true)
      expectGone(personRow, indexRow, selfRow)
    })

    it('Dossier gelöscht: beide Zeilen weg', () => {
      const dossiers = new DossierService(getDatabase())
      const preview = dossiers.deletePreview(dossierId)
      if (!preview) throw new Error('no preview')
      expect(dossiers.deleteDossier(dossierId, preview.fingerprint).ok).toBe(true)
      expectGone(personRow, indexRow, selfRow)
    })
  })
})
