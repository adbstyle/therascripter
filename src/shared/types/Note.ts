import type { DossierRef, TimelineEntry } from './Dossier'

/**
 * Notizen (#265): reiner Text, vom USER oder von einer KI-Anwendung. Sie sind
 * weder Sitzung noch PDF-Dokument und durchlaufen keine Verarbeitung.
 */
export interface Note {
  id: string
  /** Reiner, nicht vertrauenswürdiger Text; Platzhalter bleiben immer stehen. */
  text: string
  /** Zählt Textänderungen; `note:save` verlangt den Stand, auf dem geschrieben wurde. */
  rev: number
  createdAt: string
  updatedAt: string
  /** Alphabetisch wie bei Sitzungen. */
  dossiers: DossierRef[]
}

export interface NoteListItem {
  id: string
  type: 'note'
  /** Erste nicht leere Zeile (höchstens 120 Zeichen), sonst «Leere Notiz». */
  heading: string
  /** Text nach der Überschrift, höchstens 300 Zeichen. */
  excerpt: string
  createdAt: string
  updatedAt: string
  /** Lokaler Tag des Anlegens (`YYYY-MM-DD`), in SQLite gerechnet. */
  sortDay: string
  dossiers: DossierRef[]
}

/** Eintrag im Verlauf eines Patientendossiers mit Notizen. */
export type TimelineItem = TimelineEntry | NoteListItem

export interface SaveNoteInput {
  id: string
  text: string
  baseRev: number
  /** Überschreibt auch einen inzwischen geänderten Text. */
  force?: boolean
}

export type SaveNoteResult =
  | { ok: true; rev: number }
  | { ok: false; reason: 'conflict'; note: Note }
  | { ok: false; reason: 'not-found' | 'too-long' }
