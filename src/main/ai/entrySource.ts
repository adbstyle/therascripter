import { readFileSync } from 'fs'
import type { TipTapDocument } from '../../shared/types/TipTapDocument'

/** Was ein Eintrag zur Schwärzung beiträgt (#261, #265). */

export interface EntrySourceRow {
  anonymizedPath: string | null
  /** Roh: kaputtes JSON verweigert den Eintrag. */
  entityMapJson: string | null
  titleSnapshotJson: string | null
  summarySnapshotJson: string | null
}

/** NULL → leer; kaputt oder kein Objekt → wirft. */
function parseObject(json: string | null): Record<string, unknown> {
  if (json === null) return {}
  const value: unknown = JSON.parse(json)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError()
  return value as Record<string, unknown>
}

function readDocument(path: string | null): TipTapDocument {
  if (!path) throw new TypeError()
  const doc = JSON.parse(readFileSync(path, 'utf-8'))
  if (doc?.type !== 'doc' || !Array.isArray(doc.content)) throw new TypeError()
  return doc
}

/** Wirft bei fehlenden oder kaputten Daten. */
export function readEntrySource(row: EntrySourceRow) {
  return {
    document: readDocument(row.anonymizedPath),
    entityMap: parseObject(row.entityMapJson),
    snapshots: [parseObject(row.titleSnapshotJson), parseObject(row.summarySnapshotJson)]
  }
}
