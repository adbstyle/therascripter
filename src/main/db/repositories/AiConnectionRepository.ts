import type Database from 'better-sqlite3'
import { AI_CLIENT_KEYS, type AiClientKey } from '../../../shared/ai/clients'
import type { AiConnection, AiDossierRight } from '../../../shared/types/AiConnection'

/** KI-Verbindungen und ihre Rechte (Migration 024, #260). */

interface ConnectionRow {
  id: string
  client: AiClientKey
  name: string
  created_at: string
  updated_at: string
}

export interface AiConnectionRecord {
  id: string
  client: AiClientKey
  name: string
  /** normalizeDossierKey(name); schreibt ausschliesslich AiConnectionService. */
  nameNorm: string
  createdAt: string
  updatedAt: string
}

/** Ein Patientendossier, das eine Verbindung lesen darf — nur mit seiner Dossier-ID. */
export interface AiDossierAccess {
  publicId: string
  canWrite: boolean
}

const COLUMNS = 'id, client, name, created_at, updated_at'
/** Zeilen einer KI-Anwendung, die diese App-Version nicht kennt, bleiben unsichtbar. */
const KNOWN_CLIENTS = `client IN (${AI_CLIENT_KEYS.map(() => '?').join(', ')})`

export class AiConnectionRepository {
  constructor(private db: Database.Database) {}

  /** Alphabetisch nach Name. */
  list(): AiConnection[] {
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM ai_connections WHERE ${KNOWN_CLIENTS} ORDER BY name_norm, id`
      )
      .all(...AI_CLIENT_KEYS) as ConnectionRow[]
    return rows.map((row) => this.toConnection(row))
  }

  findByClient(client: AiClientKey): AiConnection | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM ai_connections WHERE client = ?`)
      .get(client) as ConnectionRow | undefined
    return row ? this.toConnection(row) : null
  }

  isNameTaken(nameNorm: string, exceptClient: AiClientKey): boolean {
    return (
      this.db
        .prepare('SELECT 1 FROM ai_connections WHERE name_norm = ? AND client <> ?')
        .get(nameNorm, exceptClient) !== undefined
    )
  }

  insert(record: AiConnectionRecord): void {
    this.db
      .prepare(
        `INSERT INTO ai_connections (id, client, name, name_norm, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.client,
        record.name,
        record.nameNorm,
        record.createdAt,
        record.updatedAt
      )
  }

  rename(id: string, name: string, nameNorm: string, updatedAt: string): void {
    this.db
      .prepare('UPDATE ai_connections SET name = ?, name_norm = ?, updated_at = ? WHERE id = ?')
      .run(name, nameNorm, updatedAt, id)
  }

  touch(id: string, updatedAt: string): void {
    this.db.prepare('UPDATE ai_connections SET updated_at = ? WHERE id = ?').run(updatedAt, id)
  }

  /** Ersetzt alle Rechte; Dossiers, die es nicht (mehr) gibt, fallen still weg. */
  replaceRights(connectionId: string, rights: readonly AiDossierRight[]): void {
    this.db.prepare('DELETE FROM ai_connection_dossiers WHERE connection_id = ?').run(connectionId)
    const insert = this.db.prepare(
      `INSERT INTO ai_connection_dossiers (connection_id, dossier_id, can_write)
       SELECT ?, id, ? FROM dossiers WHERE id = ?`
    )
    for (const { dossierId, right } of rights) {
      insert.run(connectionId, right === 'write' ? 1 : 0, dossierId)
    }
  }

  /** Die Rechte gehen per ON DELETE CASCADE mit. */
  deleteByClient(client: AiClientKey): boolean {
    return this.db.prepare('DELETE FROM ai_connections WHERE client = ?').run(client).changes > 0
  }

  /**
   * Sortiert nach der Dossier-ID: eine Reihenfolge nach Namen verriete der
   * KI-Anwendung etwas über die Patienten.
   */
  dossierAccess(connectionId: string): AiDossierAccess[] {
    const rows = this.db
      .prepare(
        `SELECT d.public_id, a.can_write
         FROM ai_connection_dossiers a
         JOIN dossiers d ON d.id = a.dossier_id
         WHERE a.connection_id = ? AND d.public_id <> ''
         ORDER BY d.public_id`
      )
      .all(connectionId) as { public_id: string; can_write: number }[]
    return rows.map((row) => ({ publicId: row.public_id, canWrite: row.can_write === 1 }))
  }

  private toConnection(row: ConnectionRow): AiConnection {
    const rights = this.db
      .prepare(
        `SELECT dossier_id, can_write FROM ai_connection_dossiers
         WHERE connection_id = ? ORDER BY dossier_id`
      )
      .all(row.id) as { dossier_id: string; can_write: number }[]
    return {
      id: row.id,
      client: row.client,
      name: row.name,
      rights: rights.map((r) => ({
        dossierId: r.dossier_id,
        right: r.can_write === 1 ? 'write' : 'read'
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }
}
