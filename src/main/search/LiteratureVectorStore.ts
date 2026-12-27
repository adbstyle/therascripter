import type Database from 'better-sqlite3'
import { LiteratureIndexRepository } from '../db/repositories/LiteratureIndexRepository'
import { VectorStore, type VectorRow } from './VectorStore'

/**
 * Vectors of the Fachliteratur, one block per work; only works with all their
 * vectors. `chunkId` is the number of the section inside the work.
 */
export class LiteratureVectorStore extends VectorStore {
  private repository: LiteratureIndexRepository

  constructor(db: Database.Database, dim?: number) {
    super(db, dim)
    this.repository = new LiteratureIndexRepository(db)
  }

  protected documentIds(modelId: string): string[] {
    return this.repository.vectorWorkIds(modelId)
  }

  protected readRows(workId: string, modelId: string): VectorRow[] {
    const stored = this.repository.vectorsOf(workId, modelId)
    if (!stored) return []
    return stored.rows.map(({ ord, vec }) => {
      const { units } = stored.sections[ord]
      return {
        chunkId: ord,
        field: 'body',
        ord,
        paraFrom: units[0][0],
        paraTo: units[units.length - 1][0],
        vec: new Int8Array(vec.buffer, vec.byteOffset, vec.byteLength)
      }
    })
  }
}
