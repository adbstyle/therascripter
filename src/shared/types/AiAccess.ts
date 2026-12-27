import type { DossierRef } from './Dossier'
import type { SessionType } from './Session'

/** Zugriffsprotokoll einer KI-Verbindung (#266): nur Zeitpunkt, Werkzeug und IDs. */

/** Was ein Zugriff betraf: Sitzungs-IDs, Dossier-IDs (public_id), Notiz-IDs, Werk-IDs. */
export interface AiAccessObjects {
  entries?: string[]
  dossiers?: string[]
  notes?: string[]
  /** Werke, aus denen Text hinausging (#284). */
  works?: string[]
  /** Werke, zu denen nur Titel, Autor, Jahr oder Zustand genannt wurden. */
  workInfos?: string[]
}

export interface AiAccess {
  id: number
  /** ISO UTC */
  at: string
  /** Name aus tools.json */
  tool: string
  changed: boolean
  objects: AiAccessObjects
}

/** Eine Seite, neueste zuerst. Was in den vier Listen fehlt, ist gelöscht. */
export interface AiAccessPage {
  accesses: AiAccess[]
  hasOlder: boolean
  entries: {
    id: string
    type: SessionType
    title: string
    titlePlain: string | null
    day: string
  }[]
  dossiers: DossierRef[]
  notes: { id: string; createdAt: string }[]
  works: { id: string; title: string; author: string; year: number | null }[]
}
