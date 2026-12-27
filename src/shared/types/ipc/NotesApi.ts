import type { DossierAssignmentResult } from '../Dossier'
import type {
  Note,
  NoteListItem,
  SetNoteTitleResult,
  NotePseudonymizeStartResult,
  NotePseudonymizeState,
  SaveNoteInput,
  SaveNoteResult
} from '../Note'

/** Payload des Events `notes:changed`. */
export interface NotesChangedData {
  /** IDs gelöschter Notizen (leer bei Anlage/Änderung). */
  deletedIds: string[]
}

/** Notizen (#265). */
export interface NotesApi {
  /** Neueste zuerst; mit `dossierId` nur die dieses Patientendossiers. */
  list(dossierId?: string): Promise<NoteListItem[]>
  get(noteId: string): Promise<Note | null>
  /** Legt eine leere Notiz an; null, wenn es das Patientendossier nicht gibt. */
  create(input?: { dossierId?: string }): Promise<Note | null>
  save(input: SaveNoteInput): Promise<SaveNoteResult>
  /** Eigener Titel; leer: wieder die erste Zeile. */
  setTitle(noteId: string, title: string): Promise<SetNoteTitleResult | null>
  assign(noteId: string, dossierId: string): Promise<DossierAssignmentResult>
  unassign(noteId: string, dossierId: string): Promise<DossierAssignmentResult>
  delete(noteId: string): Promise<void>
  /** Löscht eine nie beschriebene Notiz; true, wenn sie gelöscht wurde. */
  discardIfEmpty(noteId: string): Promise<boolean>
  /** Notizen, die aus diesem Eintrag entstanden sind (Löschdialog). */
  countFromSession(sessionId: string): Promise<number>
  /** Legt die Notiz als Markdown-Datei in die Zwischenablage (nur die Datei, kein Text). */
  exportMarkdownFile(noteId: string, fileName: string, markdown: string): Promise<void>
  /** Pseudonymisierung anstossen; läuft nach dem laufenden Verarbeitungsschritt. */
  pseudonymize(noteId: string): Promise<NotePseudonymizeStartResult>
  cancelPseudonymize(noteId: string): Promise<void>
  getPseudonymizeState(noteId: string): Promise<NotePseudonymizeState>
  onPseudonymizeState(callback: (state: NotePseudonymizeState) => void): () => void
  onChanged(callback: (data: NotesChangedData) => void): () => void
}
