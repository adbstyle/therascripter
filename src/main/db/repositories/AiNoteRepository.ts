import { randomUUID } from 'crypto'
import type Database from 'better-sqlite3'
import type { AiNote, AiNoteTarget } from '../../../shared/types/AiNote'

/**
 * KI-Notizen (#265) für die Oberfläche und das Einfügen. Ohne Rechte: was eine
 * KI-Anwendung lesen darf, steht in `AiReadRepository`. Zusammen mit
 * verknüpften Objekten löschen nur die Trigger der Migration 025.
 */
export class AiNoteRepository {
  constructor(private db: Database.Database) {}

  insert(
    text: string,
    sessionIds: string[],
    dossierIds: string[],
    id: string = randomUUID()
  ): void {
    const link = this.db.prepare(
      'INSERT INTO ai_note_links (note_id, session_id, dossier_id) VALUES (?, ?, ?)'
    )
    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO ai_notes (id, text, created_at) VALUES (?, ?, ?)')
        .run(id, text, new Date().toISOString())
      for (const sessionId of sessionIds) link.run(id, sessionId, null)
      for (const dossierId of dossierIds) link.run(id, null, dossierId)
    })()
  }

  /** Nur direkt verknüpfte, neueste zuerst. */
  list(target: AiNoteTarget): AiNote[] {
    const [column, id] =
      'sessionId' in target ? ['session_id', target.sessionId] : ['dossier_id', target.dossierId]
    return this.db
      .prepare(
        `SELECT n.id, n.text, n.created_at AS createdAt,
           (SELECT COUNT(*) FROM ai_note_links a WHERE a.note_id = n.id) AS links
         FROM ai_notes n
         JOIN ai_note_links t ON t.note_id = n.id AND t.${column} = ?
         ORDER BY n.created_at DESC, n.id DESC`
      )
      .all(id) as AiNote[]
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM ai_notes WHERE id = ?').run(id)
  }

  /**
   * Notizen, die mit dem Dossier und seinen nur ihm zugeordneten Sitzungen
   * verschwinden; `shared`: davon auch mit etwas verknüpft, das bleibt.
   */
  deletedWith(dossierId: string, exclusiveSessionIds: string[]): { ids: string[]; shared: number } {
    const rows = this.db
      .prepare(
        `SELECT n.id, EXISTS (
             SELECT 1 FROM ai_note_links o WHERE o.note_id = n.id AND NOT (
               o.dossier_id IS @dossierId
               OR (o.session_id IS NOT NULL
                 AND o.session_id IN (SELECT value FROM json_each(@sessionIds)))
             )) AS shared
         FROM ai_notes n
         WHERE EXISTS (SELECT 1 FROM ai_note_links l WHERE l.note_id = n.id
           AND (l.dossier_id = @dossierId
             OR l.session_id IN (SELECT value FROM json_each(@sessionIds))))
         ORDER BY n.id`
      )
      .all({ dossierId, sessionIds: JSON.stringify(exclusiveSessionIds) }) as {
      id: string
      shared: number
    }[]
    return { ids: rows.map((row) => row.id), shared: rows.filter((row) => row.shared).length }
  }
}
