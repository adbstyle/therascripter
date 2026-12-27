// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { LiteratureIndex } from '../LiteratureIndex'
import { LiteratureVectorStore } from '../LiteratureVectorStore'
import { SearchIndexService, type VectorPhaseDeps } from '../SearchIndexService'
import { SearchWorkerUnavailableError } from '../SearchWorker'
import { LiteratureIndexRepository } from '../../db/repositories/LiteratureIndexRepository'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LITERATURE_SEARCH_HOLD_MS } from '../../../shared/search-config'
import { addIndexedSession, createSearchTestDb } from './helpers'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'
import { addWork, buildText, longPages } from './literatureHelpers'
import type { SearchModelInfo } from '../searchModel'

// Text and vector phase of the Fachliteratur (#282) in the loop of the index.

const NOW = Date.parse('2026-06-01T00:00:00.000Z')

function setup() {
  const db = createSearchTestDb()
  const docs = new Map<string, unknown>()
  const calls: string[] = []
  const changed: string[] = []
  const vectorsChanged: string[] = []
  const activity: boolean[] = []
  const flags = {
    processing: false,
    model: TEST_MODEL as SearchModelInfo | null,
    lastSearch: Number.NEGATIVE_INFINITY
  }
  const clock = { now: NOW }
  const embed = {
    impl: async (texts: string[]): Promise<Float32Array[]> => texts.map((t) => fakeEmbed(t))
  }
  const embedDocuments = (texts: string[]): Promise<Float32Array[]> => {
    calls.push(...texts)
    return embed.impl(texts)
  }
  const repo = new LiteratureIndexRepository(db)
  const createLiterature = (): LiteratureIndex =>
    new LiteratureIndex({
      db,
      repo,
      now: () => clock.now,
      resolveModel: () => flags.model,
      embedDocuments,
      lastUserSearchAt: () => flags.lastSearch,
      onVectorsChanged: (id) => vectorsChanged.push(id),
      onChanged: () => changed.push('changed')
    })
  const literature = createLiterature()
  const vectors: VectorPhaseDeps = {
    resolveModel: () => flags.model,
    isProcessingActive: () => flags.processing,
    embedDocuments,
    onActiveChange: (active) => activity.push(active)
  }
  const createService = (index = literature): SearchIndexService =>
    new SearchIndexService(db, {
      now: () => clock.now,
      readDocument: (path) => docs.get(path),
      vectors,
      literature: index
    })
  return {
    db,
    docs,
    repo,
    literature,
    service: createService(),
    createLiterature,
    createService,
    calls,
    changed,
    vectorsChanged,
    activity,
    flags,
    clock,
    embed
  }
}

function indexRow(db: Database.Database, workId: string) {
  return db
    .prepare(
      `SELECT gen, section_count AS sections, vec_done AS done, vec_model AS model,
         vec_attempts AS attempts,
         (SELECT COUNT(*) FROM literature_vectors v WHERE v.index_id = i.id) AS vectors,
         (SELECT COUNT(*) FROM literature_vectors v WHERE v.index_id = i.id AND vec IS NULL) AS missing
       FROM literature_index i WHERE work_id = ?`
    )
    .get(workId) as
    | {
        gen: number
        sections: number
        done: number
        model: string | null
        attempts: number
        vectors: number
        missing: number
      }
    | undefined
}

describe('LiteratureIndex', () => {
  let h: ReturnType<typeof setup>

  afterEach(() => h.db.close())

  it('indexes after sessions and notes, smallest work first', () => {
    h = setup()
    addWork(h.db, 'big', longPages(3, 'gross'))
    addWork(h.db, 'small', longPages(1, 'klein'))
    addIndexedSession(h.db, h.docs, { id: 's1' }, [{ speaker: 'A', text: 'Hallo zusammen' }])
    h.service.runSlice(10_000)
    expect(indexRow(h.db, 'small')).toBeDefined()
    expect(h.db.prepare('SELECT COUNT(*) FROM search_chunks').pluck().get()).toBeGreaterThan(0)
    h.service.drain()
    expect(indexRow(h.db, 'big')).toMatchObject({ gen: 1, done: 0, vectors: 0 })
    expect(h.changed).toHaveLength(2)
  })

  it('continues a long work across time slices and stores it at once', () => {
    h = setup()
    addWork(h.db, 'w1', longPages(3, 'lang'))
    let slices = 0
    while (h.literature.textSlice(() => false)) {
      slices++
      expect(indexRow(h.db, 'w1')).toBeUndefined()
    }
    expect(slices).toBeGreaterThan(3)
    expect(indexRow(h.db, 'w1')!.sections).toBeGreaterThan(1)
  })

  it('stops between the slices of one long part', () => {
    h = setup()
    addWork(h.db, 'w1', ['wort '.repeat(40_000)])
    let steps = 0
    while (h.literature.textSlice(() => false)) steps++
    // One part, four slices of at most 50 000 characters
    expect(steps).toBeGreaterThanOrEqual(4)
    expect(indexRow(h.db, 'w1')!.sections).toBeGreaterThan(1)
  })

  it('stores an empty index for a work without words', () => {
    h = setup()
    addWork(h.db, 'w1', [''])
    h.service.drain()
    expect(indexRow(h.db, 'w1')).toMatchObject({ sections: 0, done: 1 })
    expect(h.literature.hasPendingText()).toBe(false)
  })

  it('skips a work that fails until the next start', () => {
    h = setup()
    addWork(h.db, 'w1', ['Text'])
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const spy = vi.spyOn(h.repo, 'writeIndex').mockImplementation(() => {
      throw Object.assign(new Error('secret text'), { code: 'SQLITE_FULL' })
    })
    expect(h.literature.textSlice(() => true)).toBe(false)
    expect(error).toHaveBeenCalledWith('[Search] Literature not indexed (w1, SQLITE_FULL)')
    spy.mockRestore()
    error.mockRestore()
    expect(h.createLiterature().hasPendingText()).toBe(true)
  })

  it('vectorises section by section; sessions come first after every section', async () => {
    h = setup()
    addWork(h.db, 'w1', longPages(3, 'buch'))
    h.service.drain()
    h.embed.impl = async (texts) => {
      // A session arrives while the first section of the work is computed
      if (h.calls.length === 1) {
        addIndexedSession(h.db, h.docs, { id: 's1' }, [{ speaker: 'A', text: 'Neu dazu' }])
        h.service.runTextPhase()
      }
      return texts.map((t) => fakeEmbed(t))
    }
    await h.service.runVectorPhaseToEnd()
    expect(h.calls[0]).toMatch(/^Bericht: buch Seite 0/)
    expect(h.calls[1]).toMatch(/Neu dazu/)
    expect(h.calls[2]).toMatch(/^Bericht: /)
    const row = indexRow(h.db, 'w1')!
    expect(row).toMatchObject({ done: 1, model: TEST_MODEL.modelId, vectors: row.sections })
    expect(h.vectorsChanged.at(-1)).toBe('w1')
    expect(h.activity).toEqual([true, false])
  })

  it('parses the sections and reads a part once, not for every section', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Ein Satz mit einigen Wörtern über den Alltag. '.repeat(200)])
    h.service.drain()
    const sections = vi.spyOn(h.repo, 'sections')
    const partText = vi.spyOn(h.repo, 'partText')
    await h.service.runVectorPhaseToEnd()
    expect(h.calls.length).toBeGreaterThan(3)
    expect(indexRow(h.db, 'w1')!.done).toBe(1)
    expect(sections).toHaveBeenCalledTimes(1)
    expect(partText).toHaveBeenCalledTimes(1)
  })

  it('does not switch the activity on when there is nothing to do', async () => {
    h = setup()
    await h.service.runVectorPhaseToEnd()
    expect(h.activity).toEqual([])
  })

  it('does nothing during a recording; the text phase waits as well', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Text'])
    h.service.setRecordingPause(true)
    expect(h.service.runSlice().more).toBe(false)
    expect(indexRow(h.db, 'w1')).toBeUndefined()
    h.service.setRecordingPause(false)
    h.service.drain()
    h.service.setRecordingPause(true)
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toEqual([])
  })

  it('indexes text while a session is processed, but computes no vector', async () => {
    h = setup()
    h.flags.processing = true
    addWork(h.db, 'w1', ['Text'])
    h.service.drain()
    expect(indexRow(h.db, 'w1')).toBeDefined()
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toEqual([])
  })

  it('stops within one section for a task and resumes at the next one', async () => {
    h = setup()
    addWork(h.db, 'w1', longPages(3, 'buch'))
    h.service.drain()
    h.embed.impl = async (texts) => {
      if (h.calls.length === 2) void h.service.abortVectorPhase()
      return texts.map((t) => fakeEmbed(t))
    }
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toHaveLength(2)
    expect(indexRow(h.db, 'w1')).toMatchObject({ done: 0, vectors: 1 })
    // After a restart
    await h.createService(h.createLiterature()).runVectorPhaseToEnd()
    expect(h.calls[2]).toBe(h.calls[1])
    expect(indexRow(h.db, 'w1')!.done).toBe(1)
  })

  it('writes nothing for a text replaced during embedding', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Alter Text'])
    h.service.drain()
    const oldId = h.db.prepare('SELECT id FROM literature_index').pluck().get()
    h.embed.impl = async (texts) => {
      new LiteratureRepository(h.db).queueBuild('w1', 'auto')
      buildText(h.db, 'w1', ['Neuer Text'])
      h.literature.textSlice(() => true)
      return texts.map((t) => fakeEmbed(t))
    }
    expect(await h.literature.vectorStep(() => false)).toBe('done')
    expect(h.db.prepare('SELECT id FROM literature_index').pluck().get()).not.toBe(oldId)
    expect(indexRow(h.db, 'w1')).toMatchObject({ gen: 2, done: 0, vectors: 0 })
  })

  it('writes nothing for a removed work and sends no further text of it', async () => {
    h = setup()
    addWork(h.db, 'w1', longPages(3, 'weg'))
    h.service.drain()
    h.embed.impl = async (texts) => {
      new LiteratureRepository(h.db).markDeleting('w1')
      h.literature.noteWorksDeleted(['w1'])
      return texts.map((t) => fakeEmbed(t))
    }
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toHaveLength(1)
    expect(h.db.prepare('SELECT COUNT(*) FROM literature_vectors').pluck().get()).toBe(0)
  })

  it('gives up a section after three failures and completes the work', async () => {
    h = setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    addWork(h.db, 'w1', longPages(2, 'kaputt'))
    h.service.drain()
    h.embed.impl = async (texts) => {
      if (texts[0].startsWith('Bericht: kaputt Seite 0')) throw new Error('bad page')
      return texts.map((t) => fakeEmbed(t))
    }
    for (const attempts of [1, 2]) {
      await h.service.runVectorPhaseToEnd()
      expect(indexRow(h.db, 'w1')).toMatchObject({ done: 0, attempts, vectors: 0 })
      h.clock.now += 60 * 60_000
    }
    await h.service.runVectorPhaseToEnd()
    expect(indexRow(h.db, 'w1')).toMatchObject({ done: 1, attempts: 0, missing: 1 })
    error.mockRestore()
  })

  it('does not count a missing or paused service', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Text'])
    h.service.drain()
    h.embed.impl = async () => {
      throw new SearchWorkerUnavailableError('processing')
    }
    expect(await h.literature.vectorStep(() => false)).toBe('aborted')
    expect(indexRow(h.db, 'w1')).toMatchObject({ attempts: 0, vectors: 0 })
  })

  it('starts the vectors again with another model', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Text'])
    h.service.drain()
    await h.service.runVectorPhaseToEnd()
    h.flags.model = { ...TEST_MODEL, modelId: 'other' }
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toHaveLength(2)
    expect(indexRow(h.db, 'w1')).toMatchObject({ done: 1, model: 'other', vectors: 1 })
  })

  it('holds back after a user query and reacts to an abort at once', async () => {
    h = setup()
    addWork(h.db, 'w1', ['Text'])
    h.service.drain()
    h.flags.lastSearch = h.clock.now - LITERATURE_SEARCH_HOLD_MS + 1
    expect(await h.literature.vectorStep(() => false)).toBe('held')

    const run = h.service.runVectorPhaseToEnd()
    await new Promise((r) => setImmediate(r))
    const started = performance.now()
    await h.service.abortVectorPhase()
    await run
    expect(performance.now() - started).toBeLessThan(500)
    expect(h.calls).toEqual([])
    expect(h.activity).toEqual([])

    h.clock.now += LITERATURE_SEARCH_HOLD_MS
    await h.service.runVectorPhaseToEnd()
    expect(h.calls).toHaveLength(1)
  })
})

describe('LiteratureVectorStore', () => {
  let h: ReturnType<typeof setup>

  afterEach(() => h.db.close())

  async function indexed(): Promise<void> {
    h = setup()
    addWork(h.db, 'w1', longPages(2, 'eins'))
    addWork(h.db, 'w2', ['Zwei Wörter'])
    h.service.drain()
    await h.service.runVectorPhaseToEnd()
  }

  const score = (store: LiteratureVectorStore, documentIds?: Set<string>) =>
    store.score(fakeEmbed('eins zwei'), { threshold: null, documentIds })

  it('loads complete works only, with the section number as chunk id', async () => {
    await indexed()
    addWork(h.db, 'w3', ['Noch ohne Vektor'])
    h.service.drain()
    const store = new LiteratureVectorStore(h.db)
    await store.load(TEST_MODEL.modelId)
    expect(store.sessionCount).toBe(2)
    expect(store.has('w3')).toBe(false)
    const hits = await score(store, new Set(['w1']))
    expect(hits.map((c) => c.chunkId).sort()).toEqual(
      Array.from({ length: indexRow(h.db, 'w1')!.sections }, (_, i) => i)
    )
    expect(hits.every((c) => c.sessionId === 'w1' && c.field === 'body')).toBe(true)
    expect(hits.find((c) => c.chunkId === 0)).toMatchObject({ paraFrom: 0 })
  })

  it('drops a removed work and follows a replaced one', async () => {
    await indexed()
    const store = new LiteratureVectorStore(h.db)
    await store.load(TEST_MODEL.modelId)
    store.removeSession('w1')
    expect((await score(store)).every((c) => c.sessionId === 'w2')).toBe(true)
    new LiteratureRepository(h.db).queueBuild('w2', 'auto')
    buildText(h.db, 'w2', ['Neu'])
    store.refreshSession('w2')
    expect(store.has('w2')).toBe(false)
  })

  it('stays released when released during loading', async () => {
    await indexed()
    const store = new LiteratureVectorStore(h.db)
    const loading = store.load(TEST_MODEL.modelId)
    store.release()
    await loading
    expect(store.isLoaded).toBe(false)
  })
})
