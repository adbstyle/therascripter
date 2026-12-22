import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Eine irrtümlich als Rolle eingegebene Angabe (z. B. ein Klarname) darf nach
// der Korrektur oder dem Entfernen der Person in keiner Datei der App mehr
// stehen — weder in der Datenbankdatei noch im WAL. Suche in den Rohbytes wie
// in SessionDossierService.secureDelete.test.ts.

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { initDatabase, getDatabase, closeDatabase } from '../../db/connection'
import { SessionSpeakerRepository } from '../../db/repositories/SessionSpeakerRepository'
import { DossierPeopleService } from '../DossierPeopleService'
import { DossierService } from '../DossierService'
import { SessionDossierService } from '../SessionDossierService'
import { SessionService } from '../SessionService'

const ROLE = 'Zyxwvutia'

function fileContains(path: string, needle: string): boolean {
  if (!existsSync(path)) return false
  return readFileSync(path).toString('latin1').toLowerCase().includes(needle.toLowerCase())
}

describe('DossierPeopleService — corrected and removed roles leave no trace on disk', () => {
  let dbPath: string
  let service: DossierPeopleService
  let personId: string

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'people-secure-delete-test-'))
    dbPath = join(home.path, 'therascript.db')
    initDatabase(dbPath)

    const db = getDatabase()
    service = new DossierPeopleService(db)
    const dossier = new DossierService(db).create({ firstName: 'Rolle', lastName: 'Test' })
    if (!dossier.ok) throw new Error(dossier.reason)
    const added = service.add(dossier.dossier.id, ROLE)
    if (!added.ok) throw new Error(added.reason)
    personId = added.person.id

    // Zuordnung, damit die Personen-ID auch in session_speakers samt Index steht
    const sessionId = new SessionService(db).createSession('Sitzung', 'audio').id
    new SessionDossierService(db).assign(sessionId, dossier.dossier.id)
    new SessionSpeakerRepository(db).setPerson(sessionId, dossier.dossier.id, 'A', personId, 'user')
  })

  afterEach(() => {
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  const inDb = (needle: string): boolean => fileContains(dbPath, needle)
  const inWal = (needle: string): boolean => fileContains(`${dbPath}-wal`, needle)

  // Geprüft wird vor closeDatabase: das Schliessen checkpointet selbst
  describe.each([
    ['in der Datenbankdatei (nach einem Checkpoint)', true],
    ['nur im WAL (noch kein Checkpoint)', false]
  ])('Rolle %s', (_label, checkpoint) => {
    beforeEach(() => {
      if (checkpoint) getDatabase().pragma('wal_checkpoint(TRUNCATE)')
      // Vorbedingung: die Prüfung findet Rolle und Person, solange sie bestehen
      const present = checkpoint ? inDb : inWal
      expect(present(ROLE)).toBe(true)
      expect(present(personId)).toBe(true)
    })

    it('auf «Mutter» geändert: Text weg', () => {
      expect(service.changeRole(personId, 'Mutter')).toMatchObject({ ok: true })
      expect(inDb(ROLE)).toBe(false)
      expect(inWal(ROLE)).toBe(false)
      expect(inDb(personId)).toBe(true)
    })

    it('Person entfernt: Text und Personen-ID weg', () => {
      expect(service.remove(personId)).toEqual({ ok: true })
      for (const needle of [ROLE, personId]) {
        expect(inDb(needle)).toBe(false)
        expect(inWal(needle)).toBe(false)
      }
    })
  })
})
