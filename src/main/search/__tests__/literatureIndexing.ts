import type Database from 'better-sqlite3'
import { LiteratureIndex } from '../LiteratureIndex'
import { LiteratureVectorStore } from '../LiteratureVectorStore'
import { LiteratureIndexRepository } from '../../db/repositories/LiteratureIndexRepository'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'

/** Runs both phases over all works with the stand-in model. */
export async function indexLiterature(
  db: Database.Database
): Promise<{ store: LiteratureVectorStore }> {
  const store = new LiteratureVectorStore(db)
  const index = new LiteratureIndex({
    db,
    repo: new LiteratureIndexRepository(db),
    resolveModel: () => TEST_MODEL,
    embedDocuments: async (texts) => texts.map((t) => fakeEmbed(t)),
    lastUserSearchAt: () => Number.NEGATIVE_INFINITY,
    onVectorsChanged: (id) => store.refreshSession(id),
    onChanged: () => {}
  })
  while (index.textSlice(() => true));
  while ((await index.vectorStep(() => false)) === 'done');
  await store.load(TEST_MODEL.modelId)
  return { store }
}
