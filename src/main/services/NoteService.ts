import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import { NoteRepository, storedContent, type NoteRow } from '../db/repositories/NoteRepository'
import { parseProcessedModels } from '../db/repositories/SessionRepository'
import { checkpointAfterDelete } from '../db/maintenance'
import {
  notifyDossiersChanged,
  notifyExportOutdated,
  notifyNotesChanged,
  notifyRecentChanged
} from './ChangeEvents'
import { noteExcerpt, noteHeadingAndExcerpt } from '../../shared/utils/noteText'
import { plainNoteTitle } from '../../shared/utils/noteTitle'
import { parsePlaceholderSnapshot } from '../../shared/utils/resolvePlaceholders'
import { deriveNoteContent, textToNoteDoc } from '../../shared/utils/noteDocument'
import { countWords } from '../../shared/utils/countWords'
import { countPlaceholderChips } from '../../shared/utils/countPlaceholderChips'
import { MAX_NOTE_CHARS } from '../../shared/validation/note-schemas'
import type { DossierAssignmentResult, DossierRef } from '../../shared/types/Dossier'
import type {
  Note,
  NoteListItem,
  SaveNoteInput,
  SaveNoteResult,
  SetNoteTitleResult
} from '../../shared/types/Note'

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
    return {
      id: row.id,
      text: row.text,
      ...storedContent(row),
      unchecked: row.unchecked === 1,
      title: row.title,
      titleSnapshot: parsePlaceholderSnapshot(row.titleSnapshot),
      rev: row.rev,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      processedAt: row.processedAt,
      processedWithModels: parseProcessedModels(row.processedWithModels, row.id),
      dossiers: this.dossiersOf(id)
    }
  }

  create(dossierId?: string): Note | null {
    if (dossierId !== undefined && !this.notes.dossierExists(dossierId)) return null
    const id = randomUUID()
    this.notes.insert(id, '', dossierId === undefined ? [] : [dossierId])
    notifyNotesChanged()
    if (dossierId !== undefined) notifyDossiersChanged()
    return this.get(id)
  }

  /**
   * Speichern durch den USER: reiner Text (Platzhalter unveränderter Zeilen
   * bleiben) oder Dokument mit EntityMap.
   */
  save(input: SaveNoteInput): SaveNoteResult {
    const { id, baseRev, force } = input
    const row = this.notes.find(id)
    if (!row) return { ok: false, reason: 'not-found' }
    const content =
      'document' in input
        ? { document: input.document, entityMap: input.entityMap }
        : { text: input.text }
    // Unveränderter reiner Text behält seine Platzhalter, wie sie sind
    if ('text' in content && content.text === row.text) return { ok: true, rev: row.rev }
    const next = deriveNoteContent(storedContent(row), content)
    const same =
      next.text === row.text &&
      (next.document && JSON.stringify(next.document)) === row.doc &&
      (next.entityMap && JSON.stringify(next.entityMap)) === row.entityMap
    if (same) return { ok: true, rev: row.rev }
    if (!force && baseRev !== row.rev) {
      return { ok: false, reason: 'conflict', note: this.get(id)! }
    }
    // Ein längerer Bestand (wiederhergestellter Klartext) lässt sich kürzen
    if (next.text.length > MAX_NOTE_CHARS && next.text.length > row.text.length) {
      return { ok: false, reason: 'too-long' }
    }
    this.notes.updateContent(id, content, 'user')
    checkpointAfterDelete(this.db, 'NoteService')
    // Die kopierte Datei bleibt, wie bei Sitzungen beim Speichern im Editor
    notifyNotesChanged()
    return { ok: true, rev: row.rev + 1 }
  }

  /** Eigener Titel; leer: wieder die erste Zeile. null: die Notiz gibt es nicht. */
  setTitle(id: string, title: string): SetNoteTitleResult | null {
    const row = this.notes.find(id)
    if (!row) return null
    const next = title.trim() || null
    if (next !== row.title) {
      this.notes.setTitle(id, next)
      checkpointAfterDelete(this.db, 'NoteService')
      notifyNotesChanged()
    }
    const saved = this.notes.find(id)!
    return { title: saved.title, titleSnapshot: parsePlaceholderSnapshot(saved.titleSnapshot) }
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
      notifyExportOutdated('noteIds', [noteId])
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
  const pseudo = noteHeadingAndExcerpt(row.pseudoText ?? row.text)
  // Ohne Platzhalter gibt es kein gespeichertes Dokument
  const document = storedContent(row).document ?? textToNoteDoc(row.text)
  return {
    id: row.id,
    type: 'note',
    ...(row.title
      ? {
          titled: true,
          heading: plainNoteTitle(row.title, row.entityMap, row.titleSnapshot),
          excerpt: noteExcerpt(row.text),
          headingPseudo: row.title,
          excerptPseudo: noteExcerpt(row.pseudoText ?? row.text)
        }
      : {
          titled: false,
          ...noteHeadingAndExcerpt(row.text),
          headingPseudo: pseudo.heading,
          excerptPseudo: pseudo.excerpt
        }),
    wordCount: countWords(document),
    anonymizationCount: countPlaceholderChips(document),
    unchecked: row.unchecked === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sortDay: row.sortDay,
    dossiers
  }
}
