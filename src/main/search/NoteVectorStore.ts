import { VectorStore, type VectorRow } from './VectorStore'

/** Vektoren der Notizen (#265). Abschnitts-IDs negativ, siehe `noteSearch.ts`. */
export class NoteVectorStore extends VectorStore {
  protected override documentIds(modelId: string): string[] {
    return this.db!.prepare(
      'SELECT DISTINCT note_id FROM note_chunks WHERE model_id = ? AND vec IS NOT NULL'
    )
      .pluck()
      .all(modelId) as string[]
  }

  protected override readRows(noteId: string, modelId: string): VectorRow[] {
    const rows = this.db!.prepare(
      `SELECT id, ord, para_from, para_to, vec FROM note_chunks
       WHERE note_id = ? AND model_id = ? AND vec IS NOT NULL ORDER BY id`
    ).all(noteId, modelId) as Array<{
      id: number
      ord: number
      para_from: number | null
      para_to: number | null
      vec: Buffer
    }>
    return rows.map((r) => ({
      chunkId: -r.id,
      field: 'body',
      ord: r.ord,
      paraFrom: r.para_from,
      paraTo: r.para_to,
      vec: new Int8Array(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength)
    }))
  }
}
