import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'crypto'
import { DossierPeopleRepository } from '../db/repositories/DossierPeopleRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import { notifyDossiersChanged, notifyExportOutdated, notifySessionsChanged } from './ChangeEvents'
import {
  cleanRole,
  normalizeRole,
  OWNER_ROLE,
  PRESET_ROLES,
  roleProblem,
  THERAPIST_ROLE
} from '../../shared/utils/speakerRoles'
import type { DossierPerson, PersonResult, RemovePersonResult } from '../../shared/types/Speakers'

/** Vorgegebene Rollen nach Vergleichsschlüssel, in der vorgegebenen Schreibweise. */
const PRESETS_BY_KEY = new Map(PRESET_ROLES.map((role) => [normalizeRole(role), role]))

/** Nummer 1 gehört hier immer der Klient:in des Dossiers bzw. dem User selbst. */
const ROLES_WITH_FIXED_FIRST = new Set([OWNER_ROLE, THERAPIST_ROLE].map(normalizeRole))

/**
 * Personen eines Patientendossiers erfassen, umbenennen und entfernen (#257).
 *
 * Eine Nummer geht nie an eine andere Person über; wechselt eine Person die
 * Rolle und wieder zurück, bekommt sie ihre frühere Nummer. Klient:in 1 lässt
 * sich weder ändern noch entfernen. Rollen sind freie Eingaben und können
 * irrtümlich einen Klarnamen enthalten: sie stehen nie in Logs, und nach
 * Korrektur oder Entfernen bleibt ihr Text in keiner Datei zurück.
 */
export class DossierPeopleService {
  private people: DossierPeopleRepository

  constructor(private db: Database.Database) {
    this.people = new DossierPeopleRepository(db)
  }

  /** Klient:in 1 zuerst; leer, wenn es das Dossier nicht gibt. */
  list(dossierId: string): DossierPerson[] {
    return this.people.list(dossierId)
  }

  /** Eigene Rollen aller Dossiers, solange eine Person sie trägt. */
  customRoles(): string[] {
    return this.people
      .allRoles()
      .filter((role) => !PRESETS_BY_KEY.has(normalizeRole(role)))
      .sort((a, b) => a.localeCompare(b, 'de-CH'))
  }

  add(dossierId: string, role: string): PersonResult {
    const result = this.db.transaction(() => this.create(dossierId, role))()
    if (result.ok) this.notify()
    return result
  }

  /** Wie `add`, aber in der Transaktion des Aufrufers, der die Änderung auch meldet. */
  create(dossierId: string, role: string): PersonResult {
    const salt = this.people.roleSalt(dossierId)
    if (salt === null) return { ok: false, reason: 'not-found' }
    if (roleProblem(role) !== null) return { ok: false, reason: 'invalid-role' }

    const id = randomUUID()
    const spelling = this.canonicalRole(role)
    const roleKey = this.roleKey(salt, role)
    const number = this.nextNumber(dossierId, role, roleKey)
    this.people.insert({
      id,
      dossierId,
      role: spelling,
      number,
      createdAt: new Date().toISOString()
    })
    this.people.rememberNumber(id, roleKey, number)
    return this.found(id)
  }

  /** Dieselbe Rolle nochmals zu wählen gilt als Erfolg und ändert nichts. */
  changeRole(personId: string, role: string): PersonResult {
    const { result, changedIn } = this.db.transaction(
      (): { result: PersonResult; changedIn: string | null } => {
        const unchanged = (
          result: PersonResult
        ): { result: PersonResult; changedIn: string | null } => ({ result, changedIn: null })
        const person = this.people.find(personId)
        const salt = person && this.people.roleSalt(person.dossierId)
        if (!person || salt === null) return unchanged({ ok: false, reason: 'not-found' })
        if (person.isOwner) return unchanged({ ok: false, reason: 'owner' })
        if (roleProblem(role) !== null) return unchanged({ ok: false, reason: 'invalid-role' })
        if (normalizeRole(role) === normalizeRole(person.role)) {
          return unchanged({ ok: true, person })
        }

        const roleKey = this.roleKey(salt, role)
        const number =
          this.people.ownNumber(personId, roleKey) ??
          this.nextNumber(person.dossierId, role, roleKey)
        this.people.setRole(personId, this.canonicalRole(role), number)
        this.people.rememberNumber(personId, roleKey, number)
        return { result: this.found(personId), changedIn: person.dossierId }
      }
    )()
    if (changedIn !== null) this.removedFrom(changedIn)
    return result
  }

  /** Die Sprecherzuordnungen der Person gehen per ON DELETE CASCADE mit. */
  remove(personId: string): RemovePersonResult {
    const person = this.people.find(personId)
    if (!person) return { ok: false, reason: 'not-found' }
    if (person.isOwner) return { ok: false, reason: 'owner' }
    this.people.delete(personId)
    this.removedFrom(person.dossierId)
    return { ok: true }
  }

  /** Die alte Rolle verschwindet auch aus dem WAL und aus einer kopierten Datei. */
  private removedFrom(dossierId: string): void {
    checkpointAfterDelete(this.db, 'DossierPeopleService')
    notifyExportOutdated('dossierIds', [dossierId])
    this.notify()
  }

  private found(personId: string): PersonResult {
    const person = this.people.find(personId)
    return person ? { ok: true, person } : { ok: false, reason: 'not-found' }
  }

  /**
   * Schreibweise der Vorgabe, sonst die einer bestehenden Person (aus irgendeinem
   * Dossier), sonst die eingegebene.
   */
  private canonicalRole(role: string): string {
    const key = normalizeRole(role)
    return (
      PRESETS_BY_KEY.get(key) ??
      this.people.allRoles().find((existing) => normalizeRole(existing) === key) ??
      cleanRole(role)
    )
  }

  private roleKey(salt: string, role: string): string {
    return createHash('sha256')
      .update(`${salt}\0${normalizeRole(role)}`)
      .digest('hex')
  }

  /** Vergibt die nächste Nummer der Rolle und merkt sie als vergeben. */
  private nextNumber(dossierId: string, role: string, roleKey: string): number {
    const reserved = ROLES_WITH_FIXED_FIRST.has(normalizeRole(role)) ? 1 : 0
    const number = Math.max(this.people.lastNumber(dossierId, roleKey), reserved) + 1
    this.people.setLastNumber(dossierId, roleKey, number)
    return number
  }

  /** Personenliste des Dossiers und Sprechernamen seiner Sitzungen ändern sich beide. */
  private notify(): void {
    notifySessionsChanged()
    notifyDossiersChanged()
  }
}
