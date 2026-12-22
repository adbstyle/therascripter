/** `system` = von der App ergänzt, `user` = selbst gewählt. */
export type AssignmentSource = 'user' | 'system'

/** Eine Person in der Personenliste eines Patientendossiers. */
export interface DossierPerson {
  id: string
  dossierId: string
  role: string
  number: number
  isOwner: boolean
  sessionCount: number
}

/** Schlüssel «A» → «Klient:in 1»; nur zugeordnete Sprecher. */
export type SpeakerNames = Record<string, string>

export interface AssignedSpeaker {
  name: string
  source: AssignmentSource
  /** null = der User selbst */
  personId: string | null
}

/** Die Sprecherzuordnung einer Sitzung aus Sicht eines Dossiers. */
export interface SpeakerView {
  /** Dossier, aus dessen Sicht benannt ist; null ohne Dossier. */
  dossierId: string | null
  dossierCount: number
  speakers: Record<string, AssignedSpeaker>
}

export type SpeakerTarget =
  | { kind: 'self' }
  | { kind: 'person'; personId: string }
  | { kind: 'none' }
