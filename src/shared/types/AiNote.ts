/** KI-Notizen (#265): von einer KI-Anwendung abgelegt, nicht bearbeitbar. */
export type AiNoteTarget = { sessionId: string } | { dossierId: string }

export interface AiNote {
  id: string
  /** Reiner, nicht vertrauenswürdiger Text. */
  text: string
  createdAt: string
  /** Anzahl verknüpfter Einträge und Patientendossiers. */
  links: number
}

/** `shared`: auch mit etwas verknüpft, das beim Löschen bleibt. */
export interface AiNoteCount {
  count: number
  shared: number
}
