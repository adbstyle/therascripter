import type Database from 'better-sqlite3'
import { NoteRepository } from '../db/repositories/NoteRepository'
import type { StoredChunk } from '../db/repositories/SearchIndexRepository'
import { noteHeadingAndExcerpt } from '../../shared/utils/noteText'
import { SEARCH_MAX_CANDIDATE_CHUNKS } from '../../shared/search-config'
import type { SearchHit, SearchNoteFocus, SearchDocumentResult } from '../../shared/types/Search'
import type { ChunkUnitRef } from './chunker'
import type { ParsedQuery } from './exactSearch'
import type { ChunkCandidate, RankedDocument, RankedHit } from './ranking'
import { buildHit } from './snippet'

/**
 * Notizen in der Suche (#265 AK 6). Ihre Abschnitte laufen durch dasselbe
 * Ranking wie die der Sitzungen; ihre IDs sind darin NEGATIV, damit sie sich
 * nicht mit `search_chunks.id` überschneiden. `sessionId` des Rankings ist
 * hier die Notiz-ID. Exakte Treffer haben keinen bm25 (Wert 0).
 */

export function isNoteDocument(doc: RankedDocument): boolean {
  return doc.hits[0].primary.chunkId < 0
}

interface CandidateRow {
  id: number
  note_id: string
  ord: number
  para_from: number | null
  para_to: number | null
  sort_day: string
}

export function findExactNoteCandidates(
  db: Database.Database,
  parsed: ParsedQuery,
  options: { dossierId?: string; maxCandidates?: number } = {}
): { candidates: ChunkCandidate[]; sortDays: Map<string, string>; capped: boolean } {
  const sortDays = new Map<string, string>()
  if (parsed.mode === 'none') return { candidates: [], sortDays, capped: false }
  const max = options.maxCandidates ?? SEARCH_MAX_CANDIDATE_CHUNKS
  const dossierJoin =
    options.dossierId === undefined
      ? ''
      : 'JOIN note_dossiers nd ON nd.note_id = n.id AND nd.dossier_id = ?'
  const rows = db
    .prepare(
      `SELECT c.id, c.note_id, c.ord, c.para_from, c.para_to,
              date(n.created_at, 'localtime') AS sort_day
       FROM note_chunks c JOIN notes n ON n.id = c.note_id ${dossierJoin}
       WHERE ${parsed.terms.map(() => 'instr(c.norm, ?) > 0').join(' AND ')}
       ORDER BY n.created_at DESC, c.id
       LIMIT ?`
    )
    .all(
      ...(options.dossierId === undefined ? [] : [options.dossierId]),
      ...parsed.terms,
      max + 1
    ) as CandidateRow[]
  const candidates = rows.slice(0, max).map((row): ChunkCandidate => {
    sortDays.set(row.note_id, row.sort_day)
    return {
      chunkId: -row.id,
      sessionId: row.note_id,
      field: 'body',
      ord: row.ord,
      paraFrom: row.para_from,
      paraTo: row.para_to,
      exact: { bm25: 0 }
    }
  })
  return { candidates, sortDays, capped: rows.length > max }
}

export function noteSortDays(db: Database.Database, ids: string[]): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT id, date(created_at, 'localtime') AS sort_day FROM notes
       WHERE id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(ids)) as Array<{ id: string; sort_day: string }>
  return new Map(rows.map((row) => [row.id, row.sort_day]))
}

export function noteIdsOfDossier(db: Database.Database, dossierId: string): string[] {
  return db
    .prepare('SELECT note_id FROM note_dossiers WHERE dossier_id = ?')
    .pluck()
    .all(dossierId) as string[]
}

interface ChunkRow {
  id: number
  note_id: string
  ord: number
  para_from: number | null
  para_to: number | null
  units: string
  text: string
}

function noteChunks(db: Database.Database, ids: number[]): Map<number, StoredChunk> {
  const rows = db
    .prepare(
      `SELECT id, note_id, ord, para_from, para_to, units, text FROM note_chunks
       WHERE id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(ids)) as ChunkRow[]
  return new Map(
    rows.map((row) => [
      -row.id,
      {
        id: -row.id,
        sessionId: row.note_id,
        field: 'body',
        ord: row.ord,
        paraFrom: row.para_from,
        paraTo: row.para_to,
        units: JSON.parse(row.units) as ChunkUnitRef[],
        text: row.text
      }
    ])
  )
}

/** Fundstelle als Bereich im ganzen Text der Notiz. */
function noteFocus(
  hit: SearchHit,
  chunk: StoredChunk,
  lineStarts: number[]
): SearchNoteFocus | null {
  if (hit.focus.kind !== 'hit') return null
  const at = (p: number, offset: number): number => (lineStarts[p] ?? 0) + offset
  const match = hit.focus.ranges?.[0]
  const first = chunk.units[0]
  const last = chunk.units[chunk.units.length - 1]
  if (!match && !first) return null
  return {
    kind: 'noteHit',
    start: match ? at(match.p, match.s) : at(first.p, first.s),
    end: match ? at(match.p, match.e) : at(last.p, last.e),
    anchor: hit.focus.anchor
  }
}

function buildNoteHit(
  hit: RankedHit,
  chunks: ReadonlyMap<number, StoredChunk>,
  terms: string[],
  lineStarts: number[]
): SearchHit | null {
  const built = buildHit(hit, chunks, terms)
  if (!built) return null
  const focus = noteFocus(built, chunks.get(hit.primary.chunkId)!, lineStarts)
  return focus ? { ...built, focus } : null
}

/** Treffer der Notizen; eine inzwischen geänderte oder gelöschte fällt weg. */
export function buildNoteResults(
  db: Database.Database,
  documents: RankedDocument[],
  terms: string[]
): Map<string, SearchDocumentResult> {
  const results = new Map<string, SearchDocumentResult>()
  if (documents.length === 0) return results
  const repository = new NoteRepository(db)
  const chunks = noteChunks(
    db,
    documents.flatMap((doc) => doc.hits.map((hit) => -hit.primary.chunkId))
  )
  const dossiers = repository.dossiersFor(documents.map((doc) => doc.sessionId))
  for (const doc of documents) {
    const note = repository.find(doc.sessionId)
    if (!note) continue
    const lineStarts = [0]
    for (let i = note.text.indexOf('\n'); i >= 0; i = note.text.indexOf('\n', i + 1)) {
      lineStarts.push(i + 1)
    }
    const hits = doc.hits
      .map((hit) => buildNoteHit(hit, chunks, terms, lineStarts))
      .filter((hit): hit is SearchHit => hit !== null)
    if (hits.length === 0) continue
    const { heading } = noteHeadingAndExcerpt(note.text)
    results.set(doc.sessionId, {
      id: doc.sessionId,
      type: 'note',
      title: heading,
      titlePlain: heading,
      sortDay: doc.sortDay,
      dossiers: dossiers.get(doc.sessionId) ?? [],
      hits
    })
  }
  return results
}
