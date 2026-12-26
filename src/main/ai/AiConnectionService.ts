import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { AI_CLIENTS, type AiClientKey } from '../../shared/ai/clients'
import type {
  AiConnection,
  AiDossierRight,
  AiRenameResult,
  AiSetRightsResult
} from '../../shared/types/AiConnection'
import {
  cleanDossierText,
  hasControlChars,
  isBlankDossierText,
  normalizeDossierKey
} from '../../shared/utils/dossier-normalize'
import { checkpointAfterDelete } from '../db/maintenance'
import {
  AiConnectionRepository,
  type AiDossierAccess
} from '../db/repositories/AiConnectionRepository'

export type AcceptConnectionResult =
  | { ok: true; connection: AiConnection }
  | { ok: false; reason: 'name-taken' }

/** Bereinigter Name und sein Vergleichsschlüssel; wirft bei leerem oder unzulässigem Namen. */
function checkedName(name: string): { cleanName: string; nameNorm: string } {
  if (hasControlChars(name)) throw new Error('Name enthält Steuerzeichen')
  if (isBlankDossierText(name)) throw new Error('Name darf nicht leer sein')
  const cleanName = cleanDossierText(name)
  return { cleanName, nameNorm: normalizeDossierKey(cleanName) }
}

/** Je Dossier ein Recht; widersprechen sich zwei Angaben, gilt das schwächere. */
function uniqueRights(rights: readonly AiDossierRight[]): AiDossierRight[] {
  const byDossier = new Map<string, AiDossierRight>()
  for (const entry of rights) {
    const seen = byDossier.get(entry.dossierId)
    if (!seen || entry.right === 'read') byDossier.set(entry.dossierId, entry)
  }
  return [...byDossier.values()]
}

/** KI-Verbindungen (#260). Höchstens eine pro KI-Anwendung. */
export class AiConnectionService {
  private repository: AiConnectionRepository

  constructor(private db: Database.Database) {
    this.repository = new AiConnectionRepository(db)
  }

  list(): AiConnection[] {
    return this.repository.list()
  }

  findByClient(client: AiClientKey): AiConnection | null {
    return this.repository.findByClient(client)
  }

  find(id: string): AiConnection | null {
    return this.list().find((c) => c.id === id) ?? null
  }

  /** Name der bestehenden Verbindung, sonst ein freier nach der KI-Anwendung. */
  suggestName(client: AiClientKey): string {
    const existing = this.repository.findByClient(client)
    if (existing) return existing.name
    const label = AI_CLIENTS[client].label
    let name = label
    for (let n = 2; this.repository.isNameTaken(normalizeDossierKey(name), client); n++) {
      name = `${label} ${n}`
    }
    return name
  }

  /**
   * Eine bestehende Verbindung derselben KI-Anwendung läuft weiter (#260 PC 2):
   * id und createdAt bleiben, die Rechte werden ganz ersetzt.
   */
  accept(
    client: AiClientKey,
    name: string,
    rights: readonly AiDossierRight[]
  ): AcceptConnectionResult {
    const { cleanName, nameNorm } = checkedName(name)

    let replaced = false
    const result = this.db.transaction((): AcceptConnectionResult => {
      if (this.repository.isNameTaken(nameNorm, client)) return { ok: false, reason: 'name-taken' }
      const existing = this.repository.findByClient(client)
      const id = existing?.id ?? randomUUID()
      const now = new Date().toISOString()
      if (existing) {
        this.repository.rename(id, cleanName, nameNorm, now)
        replaced = true
      } else {
        this.repository.insert({
          id,
          client,
          name: cleanName,
          nameNorm,
          createdAt: now,
          updatedAt: now
        })
      }
      this.repository.replaceRights(id, uniqueRights(rights))
      return { ok: true, connection: this.repository.findByClient(client)! }
    })()

    if (replaced) checkpointAfterDelete(this.db, 'AiConnectionService')
    return result
  }

  /** id und Rechte bleiben (#240 AK 2). */
  rename(id: string, name: string): AiRenameResult {
    const { cleanName, nameNorm } = checkedName(name)
    const result = this.db.transaction((): AiRenameResult => {
      const connection = this.find(id)
      if (!connection) return { ok: false, reason: 'connection-gone' }
      if (this.repository.isNameTaken(nameNorm, connection.client)) {
        return { ok: false, reason: 'name-taken' }
      }
      this.repository.rename(id, cleanName, nameNorm, new Date().toISOString())
      return { ok: true, connection: this.find(id)! }
    })()
    // Der alte Name soll nicht in der WAL-Datei stehen bleiben
    if (result.ok) checkpointAfterDelete(this.db, 'AiConnectionService')
    return result
  }

  /** Ersetzt die Rechte ganz (#240 AK 3). */
  setRights(id: string, rights: readonly AiDossierRight[]): AiSetRightsResult {
    const result = this.db.transaction((): AiSetRightsResult => {
      if (!this.find(id)) return { ok: false, reason: 'connection-gone' }
      this.repository.replaceRights(id, uniqueRights(rights))
      this.repository.touch(id, new Date().toISOString())
      return { ok: true, connection: this.find(id)! }
    })()
    if (result.ok) checkpointAfterDelete(this.db, 'AiConnectionService')
    return result
  }

  remove(client: AiClientKey): boolean {
    const removed = this.repository.deleteByClient(client)
    if (removed) checkpointAfterDelete(this.db, 'AiConnectionService')
    return removed
  }

  /** Frisch aus der Datenbank; null ohne Verbindung. */
  dossierAccess(client: AiClientKey): AiDossierAccess[] | null {
    const connection = this.repository.findByClient(client)
    return connection ? this.repository.dossierAccess(connection.id) : null
  }
}
