import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { NoteRepository, type NoteRow } from '../db/repositories/NoteRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import { notifyDossiersChanged, notifyNotesChanged, notifyRecentChanged } from './ChangeEvents'
import { noteHeadingAndExcerpt } from '../../shared/utils/noteText'
import { MAX_NOTE_CHARS } from '../../shared/validation/note-schemas'
import type { DossierAssignmentResult, DossierRef } from '../../shared/types/Dossier'
import type { Note, NoteListItem, SaveNoteInput, SaveNoteResult } from '../../shared/types/Note'

/**
 * Notizen des USERS (#265). Ergebnisse sind typisierte Unions — Electron
 * verstümmelt Fehlermeldungen bei `invoke`. Der Text wird nie verändert und
 * gehört in kein Log.
 */
export class NoteService {
  private notes: NoteRepository

  constructor(private db: Database.Database) {
    this.notes = new NoteRepository(db)
  }

  list(dossierId?: string): NoteListItem[] {
    const rows = this.notes.list(dossierId)
    const dossiers = this.notes.dossiersFor(rows.map((row) => row.id))
    return rows.map((row) => toListItem(row, dossiers.get(row.id) ?? []))
  }

  listItem(id: string): NoteListItem | null {
    const row = this.notes.find(id)
    return row ? toListItem(row, this.dossiersOf(id)) : null
  }

  get(id: string): Note | null {
    const row = this.notes.find(id)
    if (!row) return null
    const { sortDay: _sortDay, ...note } = row
    return { ...note, dossiers: this.dossiersOf(id) }
  }

  create(dossierId?: string): Note | null {
    if (dossierId !== undefined && !this.notes.dossierExists(dossierId)) return null
    const id = randomUUID()
    this.notes.insert(id, '', dossierId === undefined ? [] : [dossierId])
    notifyNotesChanged()
    if (dossierId !== undefined) notifyDossiersChanged()
    return this.get(id)
  }

  save({ id, text, baseRev, force }: SaveNoteInput): SaveNoteResult {
    const row = this.notes.find(id)
    if (!row) return { ok: false, reason: 'not-found' }
    if (text === row.text) return { ok: true, rev: row.rev }
    if (!force && baseRev !== row.rev) {
      return { ok: false, reason: 'conflict', note: this.get(id)! }
    }
    // Ein längerer Bestand (wiederhergestellter Klartext) lässt sich kürzen
    if (text.length > MAX_NOTE_CHARS && text.length > row.text.length) {
      return { ok: false, reason: 'too-long' }
    }
    this.notes.updateText(id, text)
    checkpointAfterDelete(this.db, 'NoteService')
    notifyNotesChanged()
    return { ok: true, rev: row.rev + 1 }
  }

  assign(noteId: string, dossierId: string): DossierAssignmentResult {
    if (!this.exists(noteId, dossierId)) return { ok: false, reason: 'not-found' }
    if (this.notes.assign(noteId, dossierId)) this.notify()
    return { ok: true }
  }

  unassign(noteId: string, dossierId: string): DossierAssignmentResult {
    if (!this.exists(noteId, dossierId)) return { ok: false, reason: 'not-found' }
    const removed = this.db.transaction(() => {
      this.notes.keepDossierAsSource(dossierId, noteId)
      return this.notes.unassign(noteId, dossierId)
    })()
    if (removed) {
      checkpointAfterDelete(this.db, 'NoteService')
      this.notify()
    }
    return { ok: true }
  }

  /** Endgültig (#265 PC 4). Eine unbekannte ID ist kein Fehler. */
  delete(id: string): void {
    if (this.notes.delete(id)) this.deleted(id)
  }

  discardIfEmpty(id: string): boolean {
    if (!this.notes.deleteIfUntouched(id)) return false
    this.deleted(id)
    return true
  }

  countFromSession(sessionId: string): number {
    return this.notes.countFromSession(sessionId)
  }

  private deleted(id: string): void {
    checkpointAfterDelete(this.db, 'NoteService')
    notifyNotesChanged([id])
    notifyDossiersChanged()
    notifyRecentChanged()
  }

  private notify(): void {
    notifyNotesChanged()
    notifyDossiersChanged()
  }

  private exists(noteId: string, dossierId: string): boolean {
    return this.notes.find(noteId) !== null && this.notes.dossierExists(dossierId)
  }

  private dossiersOf(id: string): DossierRef[] {
    return this.notes.dossiersFor([id]).get(id) ?? []
  }
}

function toListItem(row: NoteRow, dossiers: DossierRef[]): NoteListItem {
  return {
    id: row.id,
    type: 'note',
    ...noteHeadingAndExcerpt(row.text),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sortDay: row.sortDay,
    dossiers
  }
}
