import type { DossierRef, TimelineEntry } from './Dossier'
import type { EntityMap, PlaceholderSnapshot } from './EntityMap'
import type { ProcessedModelsSnapshot } from './Provenance'
import type { TipTapDocument } from './TipTapDocument'

/**
 * Notizen (#265): reiner Text, vom USER oder von einer KI-Anwendung. Sie sind
 * weder Sitzung noch PDF-Dokument und durchlaufen keine Verarbeitung.
 */
export interface Note {
  id: string
  /** Klartext, nicht vertrauenswürdig; Platzhalter-Chips stehen mit ihrem Original. */
  text: string
  /** Dokument mit Platzhaltern; null: die Notiz hat keine. */
  document: TipTapDocument | null
  entityMap: EntityMap | null
  /** Enthält vom USER geschriebenen, noch nicht pseudonymisierten Text. */
  unchecked: boolean
  /** Zählt Änderungen an Text und Platzhaltern; `note:save` verlangt den Stand, auf dem geschrieben wurde. */
  rev: number
  /** Eigener Titel; null: die erste Zeile dient als Überschrift. */
  title: string | null
  /** Bedeutung der Tokens im Titel (wie bei Sitzungen). */
  titleSnapshot: PlaceholderSnapshot | null
  createdAt: string
  updatedAt: string
  /** Letzte erfolgreiche Pseudonymisierung («Verarbeitet am»); null: keine. */
  processedAt: string | null
  /** Wie bei Sitzungen; nur für die App, nie für eine KI-Anwendung. */
  processedWithModels: ProcessedModelsSnapshot | null
  /** Alphabetisch wie bei Sitzungen. */
  dossiers: DossierRef[]
}

export interface NoteListItem {
  id: string
  type: 'note'
  /** Die Notiz hat einen eigenen Titel. */
  titled: boolean
  /** Eigener Titel (im Klartext), sonst erste nicht leere Zeile (höchstens 120 Zeichen) oder «Leere Notiz». */
  heading: string
  /** Text nach der Überschrift (mit eigenem Titel: ab Anfang), höchstens 300 Zeichen. */
  excerpt: string
  /** Wie `heading`/`excerpt`, mit Platzhaltern statt ihrem Klartext. */
  headingPseudo: string
  excerptPseudo: string
  /** Wie bei Sitzungen gezählt: ein Platzhalter ist ein Wort. */
  wordCount: number
  /** Platzhalter in der Notiz. */
  anonymizationCount: number
  unchecked: boolean
  createdAt: string
  updatedAt: string
  /** Lokaler Tag des Anlegens (`YYYY-MM-DD`), in SQLite gerechnet. */
  sortDay: string
  dossiers: DossierRef[]
}

/** Eintrag im Verlauf eines Patientendossiers mit Notizen. */
export type TimelineItem = TimelineEntry | NoteListItem

export type SaveNoteInput = {
  id: string
  baseRev: number
  /** Überschreibt auch einen inzwischen geänderten Text. */
  force?: boolean
} & ({ text: string } | { document: TipTapDocument; entityMap: EntityMap })

export interface SetNoteTitleResult {
  title: string | null
  titleSnapshot: PlaceholderSnapshot | null
}

export type NotePseudonymizeStartResult = { ok: true } | { ok: false; reason: 'not-found' }

/** Stand eines Laufs der Pseudonymisierung. Enthält nie Text der Notiz. */
export interface NotePseudonymizeState {
  noteId: string
  state: 'idle' | 'waiting' | 'running' | 'done' | 'failed'
  /** 0 bis 1, während `running`. */
  progress: number
  /** Bei `waiting`. */
  waitingFor?: 'recording' | 'processing'
  /** Bei `done`: Platzhalter in der Notiz und davon neu. */
  count?: number
  added?: number
  /** Bei `done`: der Text wurde währenddessen geändert, nicht alles ist geprüft. */
  textChanged?: boolean
  /** Bei `failed`. */
  reason?: 'failed' | 'tool-blocked'
}

export type SaveNoteResult =
  | { ok: true; rev: number }
  | { ok: false; reason: 'conflict'; note: Note }
  | { ok: false; reason: 'not-found' | 'too-long' }
