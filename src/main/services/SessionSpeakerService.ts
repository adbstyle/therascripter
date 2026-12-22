import type Database from 'better-sqlite3'
import { isDeepStrictEqual } from 'util'
import { DossierPeopleRepository } from '../db/repositories/DossierPeopleRepository'
import { SessionDossierRepository } from '../db/repositories/SessionDossierRepository'
import {
  SessionSpeakerRepository,
  type SpeakerRow
} from '../db/repositories/SessionSpeakerRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import { notifyDossiersChanged, notifySessionsChanged } from './ChangeEvents'
import { speakerNamesOf } from '../../shared/utils/speakerNames'
import { SELF_NAME } from '../../shared/utils/speakerRoles'
import type {
  AssignedSpeaker,
  AssignmentSource,
  SpeakerNames,
  SpeakerTarget,
  SpeakerView
} from '../../shared/types/Speakers'

export interface AssignSpeakerInput {
  sessionId: string
  dossierId: string | null
  speakerKey: string
  /** Alle Schlüssel des offenen Dokuments; bestimmt «genau zwei Sprecher». */
  speakerKeys: string[]
  target: SpeakerTarget
}

export type SpeakerResult = { ok: true; view: SpeakerView } | { ok: false; reason: 'not-found' }

/** Alle Zuordnungen einer Sitzung, über alle Dossiers. */
interface SessionAssignments {
  people: SpeakerRow[]
  self: { speakerKey: string; source: AssignmentSource }[]
}

/**
 * Sprecher einer Sitzung dem User selbst oder Personen eines Patientendossiers
 * zuordnen (#257).
 *
 * «Therapeut:in 1» gilt für die ganze Sitzung, eine Person nur aus Sicht ihres
 * Dossiers; ein Sprecher ist nie beides. Bei zwei Sprechern ergänzt der Dienst
 * den anderen (`system`) und nimmt nur diese eigene Ergänzung wieder zurück.
 *
 * Ändert nur Metadaten: Transkriptdatei, Titel, Zusammenfassung und
 * `search_rev` bleiben unberührt.
 */
export class SessionSpeakerService {
  private speakers: SessionSpeakerRepository
  private people: DossierPeopleRepository
  private sessionDossiers: SessionDossierRepository

  constructor(private db: Database.Database) {
    this.speakers = new SessionSpeakerRepository(db)
    this.people = new DossierPeopleRepository(db)
    this.sessionDossiers = new SessionDossierRepository(db)
  }

  /** Ist `dossierId` nicht (mehr) zugeordnet, gilt das zuerst zugeordnete Dossier. */
  view(sessionId: string, dossierId?: string): SpeakerView {
    return this.views([sessionId], dossierId)[0]
  }

  /** Ein Eintrag je angefragte Sitzung, ohne Zuordnung leer. */
  names(sessionIds: readonly string[], dossierId?: string): Record<string, SpeakerNames> {
    const views = this.views(sessionIds, dossierId)
    return Object.fromEntries(sessionIds.map((id, index) => [id, speakerNamesOf(views[index])]))
  }

  assign(input: AssignSpeakerInput): SpeakerResult {
    const { sessionId, dossierId, speakerKey: key, target } = input
    return this.change(sessionId, dossierId, () => {
      if (!this.sessionDossiers.sessionExists(sessionId)) return false
      if (dossierId !== null && !this.isAssigned(sessionId, dossierId)) return false

      let choseOwner = false
      if (target.kind === 'person') {
        const person = this.people.find(target.personId)
        if (!person || person.dossierId !== dossierId) return false
        choseOwner = person.isOwner
        this.speakers.clearSelf(sessionId, key)
        this.speakers.setPerson(sessionId, dossierId, key, person.id, 'user')
      } else if (target.kind === 'self') {
        this.speakers.clearPerson(sessionId, key)
        this.speakers.setSelf(sessionId, key, 'user')
      } else {
        this.speakers.clearSelf(sessionId, key)
        // Ohne Dossier-Sicht war keine Person zu sehen: keine entfernen
        if (dossierId !== null) this.speakers.clearPerson(sessionId, key, dossierId)
      }

      const others = new Set(input.speakerKeys)
      if (others.size !== 2 || !others.delete(key)) return true
      const [other] = others
      this.withdrawCompletion(sessionId, key, other)
      if (dossierId !== null && (target.kind === 'self' || choseOwner)) {
        this.complete(sessionId, dossierId, other, target.kind === 'self' ? 'owner' : 'self')
      }
      return true
    })
  }

  /** Dreht den User und den anderen Sprecher um, in allen Dossiers der Sitzung. */
  swap(input: {
    sessionId: string
    dossierId: string
    speakerKeys: [string, string]
  }): SpeakerResult {
    const { sessionId, dossierId, speakerKeys } = input
    return this.change(sessionId, dossierId, () => {
      const { people, self } = this.assignments(sessionId)
      const isSelf = (key: string): boolean => self.some((row) => row.speakerKey === key)
      const [selfKey, ...moreSelf] = speakerKeys.filter(isSelf)
      const [otherKey] = speakerKeys.filter((key) => !isSelf(key))
      if (selfKey === undefined || moreSelf.length > 0) return false

      const moving = people.filter((row) => row.speakerKey === otherKey)
      if (!moving.some((row) => row.dossierId === dossierId)) return false

      this.speakers.clearSelf(sessionId, selfKey)
      this.speakers.clearPerson(sessionId, otherKey)
      this.speakers.setSelf(sessionId, otherKey, 'user')
      for (const row of moving) {
        this.speakers.setPerson(sessionId, row.dossierId, selfKey, row.personId, 'user')
      }
      return true
    })
  }

  /**
   * Führt `write` in einer Transaktion aus; liefert es false, wurde nichts
   * geschrieben. Gemeldet und aus den Dateien entfernt wird nur, wenn sich eine
   * Zuordnung tatsächlich geändert hat.
   */
  private change(sessionId: string, dossierId: string | null, write: () => boolean): SpeakerResult {
    const { found, changed } = this.db.transaction(() => {
      const before = this.assignments(sessionId)
      const found = write()
      return { found, changed: found && !isDeepStrictEqual(before, this.assignments(sessionId)) }
    })()
    if (!found) return { ok: false, reason: 'not-found' }
    if (changed) {
      checkpointAfterDelete(this.db, 'SessionSpeakerService')
      notifySessionsChanged()
      notifyDossiersChanged()
    }
    return { ok: true, view: this.view(sessionId, dossierId ?? undefined) }
  }

  /** Nimmt beim anderen Sprecher zurück, was ohne die Wahl für `key` nicht mehr gilt. */
  private withdrawCompletion(sessionId: string, key: string, other: string): void {
    const { people, self } = this.assignments(sessionId)
    if (!self.some((row) => row.speakerKey === key)) {
      for (const row of people) {
        if (row.speakerKey === other && row.source === 'system') {
          this.speakers.clearPerson(sessionId, other, row.dossierId)
        }
      }
    }
    const keyIsOwner = people.some(
      (row) => row.speakerKey === key && row.isOwner && row.source === 'user'
    )
    if (!keyIsOwner && self.some((row) => row.speakerKey === other && row.source === 'system')) {
      this.speakers.clearSelf(sessionId, other)
    }
  }

  /**
   * Setzt den anderen von zwei Sprechern auf Klient:in 1 bzw. den User. Nur in
   * einem Dossier ohne weitere Personen und nie über eine Wahl des Users.
   */
  private complete(
    sessionId: string,
    dossierId: string,
    other: string,
    as: 'owner' | 'self'
  ): void {
    const [owner, ...morePeople] = this.people.list(dossierId)
    if (!owner?.isOwner || morePeople.length > 0) return

    const { people, self } = this.assignments(sessionId)
    const byUser = (row: { speakerKey: string; source: AssignmentSource }): boolean =>
      row.speakerKey === other && row.source === 'user'
    if (self.some(byUser)) return

    if (as === 'owner') {
      if (people.some((row) => byUser(row) && row.dossierId === dossierId)) return
      this.speakers.setPerson(sessionId, dossierId, other, owner.id, 'system')
    } else {
      if (people.some(byUser)) return
      this.speakers.setSelf(sessionId, other, 'system')
    }
  }

  private isAssigned(sessionId: string, dossierId: string): boolean {
    return this.speakers.dossierIds([sessionId]).get(sessionId)?.includes(dossierId) ?? false
  }

  private assignments(sessionId: string): SessionAssignments {
    return {
      people: this.speakers.personRows([sessionId]).get(sessionId) ?? [],
      self: this.speakers.selfRows([sessionId]).get(sessionId) ?? []
    }
  }

  /** Sichten in der Reihenfolge der IDs, mit einer Abfrage pro Tabelle. */
  private views(sessionIds: readonly string[], dossierId?: string): SpeakerView[] {
    const dossierIds = this.speakers.dossierIds(sessionIds)
    const people = this.speakers.personRows(sessionIds)
    const self = this.speakers.selfRows(sessionIds)

    return sessionIds.map((sessionId) => {
      const assigned = dossierIds.get(sessionId) ?? []
      const current = assigned.find((id) => id === dossierId) ?? assigned[0] ?? null
      const entries: [string, AssignedSpeaker][] = []
      for (const { speakerKey, source } of self.get(sessionId) ?? []) {
        entries.push([speakerKey, { name: SELF_NAME, source, personId: null }])
      }
      for (const row of people.get(sessionId) ?? []) {
        if (row.dossierId !== current) continue
        const { personId, source } = row
        entries.push([row.speakerKey, { name: `${row.role} ${row.number}`, source, personId }])
      }
      return {
        dossierId: current,
        dossierCount: assigned.length,
        speakers: Object.fromEntries(entries)
      }
    })
  }
}
