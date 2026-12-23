import type Database from 'better-sqlite3'
import type { AssignmentSource } from '../../../shared/types/Speakers'

/** Ein Sprecher, der aus Sicht eines Dossiers eine Person ist. */
export interface SpeakerRow {
  dossierId: string
  speakerKey: string
  personId: string
  role: string
  number: number
  isOwner: boolean
  source: AssignmentSource
}

/** Gruppiert Zeilen nach Sitzung; Sitzungen ohne Zeile fehlen in der Map. */
function groupBySession<R extends { session_id: string }, T>(
  rows: R[],
  map: (row: R) => T
): Map<string, T[]> {
  const result = new Map<string, T[]>()
  for (const row of rows) {
    const list = result.get(row.session_id)
    if (list) list.push(map(row))
    else result.set(row.session_id, [map(row)])
  }
  return result
}

/**
 * Welcher Sprecher einer Sitzung wer ist (Migration 022): `session_speakers`
 * pro Dossier, `session_therapists` für den User selbst über alle Dossiers.
 *
 * Dass ein Sprecher nie in beiden Tabellen steht, sichert der Dienst in einer
 * Transaktion. Sitzungen im Löschen (deleting_at) liest keine Abfrage.
 */
export class SessionSpeakerRepository {
  constructor(private db: Database.Database) {}

  /** Dossiers je Sitzung, das zuerst zugeordnete zuerst. */
  dossierIds(sessionIds: readonly string[]): Map<string, string[]> {
    const rows = this.db
      .prepare(
        `SELECT sd.session_id, sd.dossier_id
         FROM session_dossiers sd
         JOIN sessions s ON s.id = sd.session_id AND s.deleting_at IS NULL
         WHERE sd.session_id IN (SELECT value FROM json_each(?))
         ORDER BY sd.assigned_at, sd.dossier_id`
      )
      .all(JSON.stringify(sessionIds)) as { session_id: string; dossier_id: string }[]
    return groupBySession(rows, (row) => row.dossier_id)
  }

  personRows(sessionIds: readonly string[]): Map<string, SpeakerRow[]> {
    const rows = this.db
      .prepare(
        `SELECT sp.session_id, sp.dossier_id, sp.speaker_key, sp.person_id, sp.source,
                p.role, p.number, p.is_owner
         FROM session_speakers sp
         JOIN sessions s ON s.id = sp.session_id AND s.deleting_at IS NULL
         JOIN dossier_people p ON p.id = sp.person_id
         WHERE sp.session_id IN (SELECT value FROM json_each(?))
         ORDER BY sp.dossier_id, sp.speaker_key`
      )
      .all(JSON.stringify(sessionIds)) as {
      session_id: string
      dossier_id: string
      speaker_key: string
      person_id: string
      source: AssignmentSource
      role: string
      number: number
      is_owner: number
    }[]
    return groupBySession(rows, (row) => ({
      dossierId: row.dossier_id,
      speakerKey: row.speaker_key,
      personId: row.person_id,
      role: row.role,
      number: row.number,
      isOwner: row.is_owner === 1,
      source: row.source
    }))
  }

  selfRows(
    sessionIds: readonly string[]
  ): Map<string, { speakerKey: string; source: AssignmentSource }[]> {
    const rows = this.db
      .prepare(
        `SELECT st.session_id, st.speaker_key, st.source
         FROM session_therapists st
         JOIN sessions s ON s.id = st.session_id AND s.deleting_at IS NULL
         WHERE st.session_id IN (SELECT value FROM json_each(?))
         ORDER BY st.speaker_key`
      )
      .all(JSON.stringify(sessionIds)) as {
      session_id: string
      speaker_key: string
      source: AssignmentSource
    }[]
    return groupBySession(rows, (row) => ({ speakerKey: row.speaker_key, source: row.source }))
  }

  /** Ersetzt eine bestehende Zuordnung des Sprechers in diesem Dossier. */
  setPerson(
    sessionId: string,
    dossierId: string,
    key: string,
    personId: string,
    source: AssignmentSource
  ): void {
    this.db
      .prepare(
        `INSERT INTO session_speakers (session_id, dossier_id, speaker_key, person_id, source)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (session_id, dossier_id, speaker_key)
         DO UPDATE SET person_id = excluded.person_id, source = excluded.source`
      )
      .run(sessionId, dossierId, key, personId, source)
  }

  setSelf(sessionId: string, key: string, source: AssignmentSource): void {
    this.db
      .prepare(
        `INSERT INTO session_therapists (session_id, speaker_key, source) VALUES (?, ?, ?)
         ON CONFLICT (session_id, speaker_key) DO UPDATE SET source = excluded.source`
      )
      .run(sessionId, key, source)
  }

  /** Ohne `dossierId` in allen Dossiers. Liefert die Anzahl entfernter Zuordnungen. */
  clearPerson(sessionId: string, key: string, dossierId?: string): number {
    return this.db
      .prepare(
        `DELETE FROM session_speakers
         WHERE session_id = ? AND speaker_key = ? AND dossier_id = COALESCE(?, dossier_id)`
      )
      .run(sessionId, key, dossierId ?? null).changes
  }

  clearSelf(sessionId: string, key: string): number {
    return this.db
      .prepare('DELETE FROM session_therapists WHERE session_id = ? AND speaker_key = ?')
      .run(sessionId, key).changes
  }
}
