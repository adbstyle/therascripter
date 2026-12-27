import type Database from 'better-sqlite3'
import type { LiteratureLinkTarget } from '../../shared/types/Literature'
import type { LiteratureActionResult } from '../../shared/types/ipc/LiteratureApi'
import { checkpointAfterDelete } from '../db/maintenance'
import { LiteratureLinkRepository } from '../db/repositories/LiteratureLinkRepository'
import { LiteratureRepository } from '../db/repositories/LiteratureRepository'
import { notifyLiteratureChanged, notifySessionsChanged } from '../services/ChangeEvents'

const NOT_FOUND = { ok: false, reason: 'not-found' } as const

/**
 * Linking works and unlinking them (#279). Both work in every processing state
 * of the work and every status of the entry, and both are idempotent. A link
 * changes neither text, `search_rev` nor exports.
 */
export class LiteratureLinkService {
  private works: LiteratureRepository
  private links: LiteratureLinkRepository

  constructor(private db: Database.Database) {
    this.works = new LiteratureRepository(db)
    this.links = new LiteratureLinkRepository(db)
  }

  link(workId: string, target: LiteratureLinkTarget): LiteratureActionResult {
    if (!this.exists(workId, target)) return NOT_FOUND
    if (this.links.link(workId, target)) this.notify(target)
    return { ok: true }
  }

  unlink(workId: string, target: LiteratureLinkTarget): LiteratureActionResult {
    if (!this.exists(workId, target)) return NOT_FOUND
    if (this.links.unlink(workId, target)) {
      // The removed link must not stay in the WAL
      checkpointAfterDelete(this.db, 'Literature')
      this.notify(target)
    }
    return { ok: true }
  }

  private exists(workId: string, target: LiteratureLinkTarget): boolean {
    return this.works.get(workId) !== null && this.links.targetExists(target)
  }

  /** The cards of entries show their works, so their lists reload as well. */
  private notify(target: LiteratureLinkTarget): void {
    notifyLiteratureChanged()
    if (target.kind === 'session') notifySessionsChanged()
  }
}
