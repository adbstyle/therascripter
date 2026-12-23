import type {
  AssignSpeakerInput,
  DossierPerson,
  PersonResult,
  RemovePersonResult,
  SpeakerNames,
  SpeakerResult,
  SpeakerView
} from '../Speakers'

/**
 * Personen eines Patientendossiers und die Zuordnung der Sprecher (#257).
 * Änderungen melden `sessions:changed` und `dossiers:changed`.
 */
export interface SpeakerApi {
  /** Personen des Dossiers, Klient:in 1 zuerst. */
  people(dossierId: string): Promise<DossierPerson[]>
  /** Eigene Rollen aus allen Dossiers. */
  customRoles(): Promise<string[]>
  addPerson(dossierId: string, role: string): Promise<PersonResult>
  changeRole(personId: string, role: string): Promise<PersonResult>
  removePerson(personId: string): Promise<RemovePersonResult>
  /** Ohne (gültiges) `dossierId` gilt das zuerst zugeordnete Dossier. */
  view(sessionId: string, dossierId?: string): Promise<SpeakerView>
  /** Sprechernamen je Sitzungs-ID; Rückfall wie bei `view`. */
  names(sessionIds: string[], dossierId?: string): Promise<Record<string, SpeakerNames>>
  assign(input: AssignSpeakerInput): Promise<SpeakerResult>
  swap(sessionId: string, dossierId: string, speakerKeys: [string, string]): Promise<SpeakerResult>
}
