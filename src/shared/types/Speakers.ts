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
  /** Legt die Person im Dossier an und ordnet sie zu, beides oder nichts. */
  | { kind: 'newPerson'; role: string }
  | { kind: 'none' }

export interface AssignSpeakerInput {
  sessionId: string
  dossierId: string | null
  speakerKey: string
  /** Alle Schlüssel des offenen Dokuments; bestimmt «genau zwei Sprecher». */
  speakerKeys: string[]
  target: SpeakerTarget
}

export type SpeakerResult =
  | { ok: true; view: SpeakerView }
  | { ok: false; reason: 'not-found' | 'invalid-role' }

export type PersonResult =
  | { ok: true; person: DossierPerson }
  | { ok: false; reason: 'not-found' | 'owner' | 'invalid-role' }

export type RemovePersonResult = { ok: true } | { ok: false; reason: 'not-found' | 'owner' }
