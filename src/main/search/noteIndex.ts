import type Database from 'better-sqlite3'
import { normalizeSearchText } from '../../shared/utils/search-normalize'
import { SEARCH_VECTOR_EDIT_RETRY_MAX_FAILURES } from '../../shared/search-config'
import { plainNoteTitle } from '../../shared/utils/noteTitle'
import { buildSearchSections, sectionIndexText, type SearchSection } from './chunker'

/**
 * Suchabschnitte der Notizen (#265 AK 6, Tabelle `note_chunks`). Eine Zeile der
 * Notiz zählt wie ein Absatz; `units[].p` ist der Zeilenindex. Ein eigener
 * Titel ist ein Abschnitt ohne Absätze (`para_from` NULL). Die Abschnitte
 * entstehen in derselben Transaktion wie der Text, die exakte Suche ist damit
 * sofort aktuell. Vektoren unveränderter Abschnitte werden übernommen, die
 * übrigen rechnet die Vektorphase nach.
 */

type Listener = (noteId: string) => void
const listeners = new Set<Listener>()

/** Main-seitig, synchron: Abschnitte oder Vektoren einer Notiz haben sich geändert. */
export function onNoteIndexed(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notifyNoteIndexed(noteId: string): void {
  for (const listener of listeners) {
    try {
      listener(noteId)
    } catch (error) {
      console.error('[Search] Beobachter der Notizen fehlgeschlagen:', error)
    }
  }
}

export function noteSections(text: string, title = ''): SearchSection[] {
  const document = {
    type: 'doc',
    content: text.split('\n').map((line) => ({
      type: 'paragraph',
      content: line.length > 0 ? [{ type: 'text', text: line }] : []
    }))
  }
  return buildSearchSections({ type: 'audio', title, summary: null, document })
}

interface KeptVector {
  text: string
  vec: Buffer
  vec_scale: number
  model_id: string
}

/** Abschnitte der Notiz ersetzen. Ohne Notiz passiert nichts. */
export function indexNote(db: Database.Database, noteId: string): void {
  db.transaction(() => {
    const note = db
      .prepare(
        `SELECT text, title, entity_map AS entityMap, title_entity_snapshot AS titleSnapshot
         FROM notes WHERE id = ?`
      )
      .get(noteId) as
      | {
          text: string
          title: string | null
          entityMap: string | null
          titleSnapshot: string | null
        }
      | undefined
    if (!note) return
    const kept = new Map(
      (
        db
          .prepare(
            `SELECT text, vec, vec_scale, model_id FROM note_chunks
             WHERE note_id = ? AND vec IS NOT NULL`
          )
          .all(noteId) as KeptVector[]
      ).map((row) => [row.text, row])
    )
    db.prepare('DELETE FROM note_chunks WHERE note_id = ?').run(noteId)
    const insert = db.prepare(
      `INSERT INTO note_chunks
         (note_id, ord, para_from, para_to, units, text, norm, vec, vec_scale, model_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const title = note.title ? plainNoteTitle(note.title, note.entityMap, note.titleSnapshot) : ''
    for (const section of noteSections(note.text, title)) {
      // Titel werden wie bei Sitzungen nie nach Bedeutung gesucht
      const vector = section.field === 'title' ? undefined : kept.get(section.text)
      insert.run(
        noteId,
        section.ord,
        section.paraFrom,
        section.paraTo,
        JSON.stringify(section.units),
        section.text,
        normalizeSearchText(sectionIndexText(section)),
        vector?.vec ?? null,
        vector?.vec_scale ?? null,
        vector?.model_id ?? null
      )
    }
    db.prepare(
      `UPDATE notes SET indexed_rev = rev, vec_next_attempt_at = CASE
         WHEN vec_attempts < ${SEARCH_VECTOR_EDIT_RETRY_MAX_FAILURES} THEN NULL
         ELSE vec_next_attempt_at END
       WHERE id = ?`
    ).run(noteId)
  })()
  notifyNoteIndexed(noteId)
}

/** Notizen ohne aktuelle Abschnitte (Bestand aus der Migration). */
export function findNotesToIndex(db: Database.Database, limit: number): string[] {
  return db
    .prepare('SELECT id FROM notes WHERE indexed_rev <> rev ORDER BY updated_at DESC, id LIMIT ?')
    .pluck()
    .all(limit) as string[]
}

export interface PendingNoteBatch {
  noteId: string
  attempts: number
  chunks: Array<{ id: number; text: string }>
}

/**
 * Nächste Abschnitte ohne Vektor des Modells, alle aus derselben Notiz. Immer
 * frisch gelesen: von einer gelöschten Notiz geht so nichts mehr an den
 * Suchprozess.
 */
export function findPendingNoteVectors(
  db: Database.Database,
  modelId: string,
  now: string,
  quietBefore: string,
  limit: number
): PendingNoteBatch | null {
  const note = db
    .prepare(
      `SELECT n.id, n.vec_attempts AS attempts FROM notes n
       WHERE n.updated_at <= ?
         AND (n.vec_next_attempt_at IS NULL OR n.vec_next_attempt_at <= ?)
         AND EXISTS (SELECT 1 FROM note_chunks c WHERE c.note_id = n.id
                     AND c.para_from IS NOT NULL AND (c.vec IS NULL OR c.model_id IS NOT ?))
       ORDER BY n.updated_at DESC, n.id LIMIT 1`
    )
    .get(quietBefore, now, modelId) as { id: string; attempts: number } | undefined
  if (!note) return null
  const chunks = db
    .prepare(
      `SELECT id, text FROM note_chunks
       WHERE note_id = ? AND para_from IS NOT NULL AND (vec IS NULL OR model_id IS NOT ?)
       ORDER BY length(text) DESC, id LIMIT ?`
    )
    .all(note.id, modelId, limit) as Array<{ id: number; text: string }>
  return { noteId: note.id, attempts: note.attempts, chunks }
}

export function writeNoteVectors(
  db: Database.Database,
  noteId: string,
  modelId: string,
  rows: Array<{ id: number; vec: Buffer; scale: number }>
): void {
  db.transaction(() => {
    const update = db.prepare(
      'UPDATE note_chunks SET vec = ?, vec_scale = ?, model_id = ? WHERE id = ?'
    )
    for (const row of rows) update.run(row.vec, row.scale, modelId, row.id)
    db.prepare('UPDATE notes SET vec_attempts = 0, vec_next_attempt_at = NULL WHERE id = ?').run(
      noteId
    )
  })()
  notifyNoteIndexed(noteId)
}

export function recordNoteVectorFailure(
  db: Database.Database,
  noteId: string,
  nextAttemptAt: string
): void {
  db.prepare(
    'UPDATE notes SET vec_attempts = vec_attempts + 1, vec_next_attempt_at = ? WHERE id = ?'
  ).run(nextAttemptAt, noteId)
}
