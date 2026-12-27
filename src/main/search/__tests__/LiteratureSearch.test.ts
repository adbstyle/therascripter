// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { LiteratureSearch, type LiteratureSearchOptions } from '../LiteratureSearch'
import { SemanticRequestTracker } from '../../ipc/search-handlers'
import { createScopedSearch, type ScopedSearchRuntime } from '../scopedSearch'
import { SearchService } from '../SearchService'
import { VectorStore } from '../VectorStore'
import { LiteratureIndexRepository } from '../../db/repositories/LiteratureIndexRepository'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { DossierService } from '../../services/DossierService'
import { addIndexedSession, createSearchTestDb, indexAll, createIndexService } from './helpers'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'
import { addWork, longPages } from './literatureHelpers'
import { indexLiterature } from './literatureIndexing'

// Search in the Fachliteratur (#282, #283) and the dispatch by scope.

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: { isPackaged: false } }))
vi.mock('../../utils/ipc-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/ipc-helpers')>()),
  sendToRenderer: vi.fn()
}))

const open: Database.Database[] = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

async function setup(works: Record<string, string[]> = {}) {
  const db = createSearchTestDb()
  open.push(db)
  for (const [id, pages] of Object.entries(works)) addWork(db, id, pages)
  const { store } = await indexLiterature(db)
  const embed = vi.fn(async (text: string) => fakeEmbed(text))
  const semantic = {
    embedQuery: embed,
    getState: () => ({ phase: 'ready' as const, reason: null }),
    resolveModel: () => TEST_MODEL,
    store
  }
  const search = new LiteratureSearch({ db, semantic })
  const touch = vi.fn()
  const runtime: ScopedSearchRuntime = {
    worker: { touchUserSearch: touch },
    literatureStore: store,
    semanticDeps: { ...semantic, store: new VectorStore(db) }
  }
  return { db, store, search, semantic, embed, runtime, touch }
}

const options = (patch: Partial<LiteratureSearchOptions> = {}): LiteratureSearchOptions => ({
  workIds: null,
  titles: true,
  perWork: 3,
  maxWorks: 100,
  maxSemanticWorks: 20,
  threshold: 0.99,
  ...patch
})

function dossier(db: Database.Database): string {
  const created = new DossierService(db).create({ firstName: 'Vera', lastName: 'Test' })
  if (!created.ok) throw new Error('no dossier')
  return created.dossier.id
}

describe('literature search', () => {
  it('cuts the hits per work and keeps two hits on one page apart', async () => {
    const page = longPages(8, 'Ankerwort').join(' ')
    const { search } = await setup({ a: [page], b: longPages(5, 'Ankerwort') })
    const found = await search.find('Ankerwort', options())
    expect(found.works.map((w) => [w.id, w.hits.length])).toEqual(
      expect.arrayContaining([
        ['a', 3],
        ['b', 3]
      ])
    )
    const inWork = await search.find(
      'Ankerwort',
      options({ workIds: () => ['b'], perWork: 10, titles: false })
    )
    expect(inWork.works).toHaveLength(1)
    expect(inWork.works[0].hits.length).toBeGreaterThan(3)
  })

  it('gives focus offsets into the part text and a raw anchor', async () => {
    const text = `Vorweg.\nDie Ängste nehmen ab. ${'Mehr Text. '.repeat(20)}`.trim()
    const { search } = await setup({ a: ['', text] })
    const [work] = (await search.find('aengste', options())).works
    const { focus, snippet, kind } = work.hits[0]
    expect(kind).toBe('exact')
    expect(focus!.passage).toEqual({ gen: 1, part: 1, start: 0, end: text.length })
    expect(focus!.marks.map((m) => text.slice(m.start, m.end))).toEqual(['Ängste'])
    expect(focus!.snippet).toBe(text.slice(focus!.marks[0].start, focus!.marks[0].start + 120))
    expect(snippet.text).not.toContain('\n')
  })

  it('finds by meaning with a focus without marks', async () => {
    const text = 'Schlafstörungen lindern durch feste Zeiten'
    const { search } = await setup({ a: [text], b: ['Ganz anderes Thema über Gärten'] })
    const answer = await search.findAll(text, options({ threshold: 0.9 }))
    expect(answer.semantic).toBe('complete')
    expect(answer.literature.works.map((w) => w.id)).toEqual(['a'])
    // Every word is there, so this one is exact; the words alone are not needed
    const byMeaning = await search.findAll(`${text} zzz`, options({ threshold: 0.5 }))
    expect(byMeaning.literature.works[0].hits[0]).toMatchObject({
      kind: 'semantic',
      focus: { marks: [], passage: { part: 0, start: 0, end: text.length } }
    })
  })

  it('matches title and author, also of an unreadable work; a year alone finds nothing', async () => {
    const { db, search } = await setup({ a: ['Text ohne Treffer'] })
    const repo = new LiteratureRepository(db)
    repo.create({
      id: 'u',
      format: 'pdf',
      fileName: 'u.pdf',
      title: 'Über Ängste',
      author: 'Grünberg',
      year: 2019
    })
    const found = await search.find('gruenberg 2019', options())
    expect(found.works).toEqual([
      expect.objectContaining({
        id: 'u',
        hits: [expect.objectContaining({ field: 'author', kind: 'exact' })]
      })
    ])
    expect((await search.find('2019', options())).works).toEqual([])
    expect((await search.find('aengste', options({ titles: false }))).works).toEqual([])
  })

  it('limits the works found by meaning alone, not the exact ones', async () => {
    const works = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((id) => [id, ['Ruhe und Schlaf am Abend']])
    )
    const { search } = await setup(works)
    const limited = await search.findAll(
      'Ruhe und Schlaf am Abend zzz',
      options({ threshold: 0.5, maxSemanticWorks: 2 })
    )
    expect(limited.literature.works).toHaveLength(2)
    expect(limited.literature.truncated).toBe(true)
    const exact = await search.findAll('Schlaf', options({ maxSemanticWorks: 0 }))
    expect(exact.literature.works).toHaveLength(4)
    expect(exact.literature.truncated).toBe(false)
    expect((await search.find('Schlaf', options({ maxWorks: 3 }))).truncated).toBe(true)
  })

  it('drops works removed, unlinked or rebuilt between scan and answer', async () => {
    const { db, search, semantic, embed } = await setup({
      a: ['Wortlaut eins'],
      b: ['Wortlaut zwei'],
      c: ['Wortlaut drei']
    })
    const linked = new Set(['a', 'b', 'c'])
    const repo = new LiteratureRepository(db)
    embed.mockImplementationOnce(async (text) => {
      await new Promise((r) => setImmediate(r))
      linked.delete('a')
      repo.markDeleting('b')
      repo.queueBuild('c', 'auto')
      return fakeEmbed(text)
    })
    const answer = await search.findAll(
      'Wortlaut',
      options({ workIds: () => [...linked], threshold: null })
    )
    // The rebuilding work keeps its old text until the new one is published
    expect(answer.literature.works.map((w) => w.id)).toEqual(['c'])
    expect(semantic.store.has('a')).toBe(true)
    db.prepare(
      'UPDATE literature_works SET text_gen = 2, build_gen = NULL, build_queued_at = NULL WHERE id = ?'
    ).run('c')
    expect((await search.find('Wortlaut', options({ workIds: () => ['c'] }))).works).toEqual([])
  })

  it('checks the works once more after the hits are built', async () => {
    const { db, search } = await setup({ a: ['Wortlaut eins'], b: ['Wortlaut zwei'] })
    const repo = new LiteratureRepository(db)
    const original = LiteratureIndexRepository.prototype.partText
    const spy = vi
      .spyOn(LiteratureIndexRepository.prototype, 'partText')
      .mockImplementationOnce(function (this: LiteratureIndexRepository, ...args) {
        repo.markDeleting('a')
        repo.markDeleting('b')
        return original.apply(this, args)
      })
    const found = await search.find('Wortlaut', options())
    expect(found).toMatchObject({ works: [], coverage: { total: 0 } })
    spy.mockRestore()
  })

  it('counts the coverage, without a model too', async () => {
    const { db, search, store } = await setup({
      full: ['Ganzer Text'],
      partial: ['Text'],
      none: ['']
    })
    new LiteratureRepository(db).create({
      id: 'new',
      format: 'pdf',
      fileName: 'n.pdf',
      title: 'Neu',
      author: '',
      year: null
    })
    db.prepare('UPDATE literature_works SET textless_count = 1 WHERE id = ?').run('partial')
    expect(search.coverage(null)).toEqual({ total: 4, pending: 1, unreadable: 1, partial: 1 })
    db.prepare('UPDATE literature_index SET vec_done = 0 WHERE work_id = ?').run('full')
    expect(search.coverage(['full'])).toMatchObject({ pending: 1 })
    expect(search.incomplete(['full', 'partial'])).toEqual(new Set(['full']))
    const exactOnly = new LiteratureSearch({ db })
    expect(exactOnly.coverage(['full'])).toMatchObject({ pending: 0 })
    expect((await exactOnly.findAll('Text', options())).semantic).toBe('model-missing')
    store.release()
  })

  it('keeps the exact hits while sessions are processed, and reports a superseded request', async () => {
    const { db, semantic, embed } = await setup({ a: ['Ankerwort hier'] })
    const busy = new LiteratureSearch({
      db,
      semantic: { ...semantic, getState: () => ({ phase: 'stopped', reason: 'processing' }) }
    })
    const answer = await busy.findAll('Ankerwort', options())
    expect(answer.semantic).toBe('unavailable-processing')
    expect(answer.literature.works).toHaveLength(1)
    expect(embed).not.toHaveBeenCalled()
    const late = new LiteratureSearch({ db, semantic })
    expect((await late.findAll('Ankerwort', options({ isCancelled: () => true }))).semantic).toBe(
      'superseded'
    )
  })

  it('gives an AI application sections with one passage per page, filtered before the limit', async () => {
    const { search } = await setup({
      a: ['Ankerwort am Ende', 'und Anfang der nächsten'],
      b: longPages(4, 'Ankerwort')
    })
    const scope = { workIds: ['a', 'b'], perWork: 2, limit: 15, threshold: null }
    const hits = await search.exact('Ankerwort', scope)
    expect(hits.filter((h) => h.workId === 'b')).toHaveLength(2)
    expect(hits.find((h) => h.workId === 'a')).toEqual({
      workId: 'a',
      kind: 'exact',
      passages: [
        { gen: 1, part: 0, start: 0, end: 17 },
        { gen: 1, part: 1, start: 0, end: 23 }
      ]
    })
    const only = await search.complete('Ankerwort', { ...scope, workIds: ['a'], limit: 1 })
    expect(only.semantic).toBe('complete')
    expect(only.hits.map((h) => h.workId)).toEqual(['a'])
    expect(await search.exact('Ankerwort', { ...scope, workIds: [] })).toEqual([])
  })
})

describe('scoped search', () => {
  it('leaves the search over all entries as it was, and synchronous', async () => {
    const { db, runtime, touch } = await setup({ a: ['Ankerwort hier'] })
    const docs = new Map<string, unknown>()
    addIndexedSession(db, docs, { id: 's1' }, [{ text: 'Ankerwort in der Sitzung' }])
    indexAll(createIndexService(db, docs))
    const input = { requestId: 1, query: 'Ankerwort', scope: { kind: 'all' as const } }
    const result = createScopedSearch(db, runtime).query(input)
    expect(result).toEqual(new SearchService(db, { semantic: runtime.semanticDeps }).query(input))
    expect(result).toMatchObject({ literature: null })
    expect(touch).toHaveBeenCalled()
  })

  it('adds the linked works to a dossier search, without title hits, embedding once', async () => {
    const { db, runtime, embed } = await setup({
      a: ['Ankerwort hier'],
      b: ['Ankerwort dort'],
      c: ['Anderes']
    })
    const id = dossier(db)
    new LiteratureLinkRepository(db).link('a', { kind: 'dossier', id })
    new LiteratureLinkRepository(db).link('c', { kind: 'dossier', id })
    const scoped = createScopedSearch(db, runtime)
    const scope = { kind: 'dossier' as const, dossierId: id }
    const exact = await scoped.query({ requestId: 1, query: 'Ankerwort', scope })
    expect(exact.semantic).toBe('pending')
    expect(exact.literature!.works.map((w) => w.id)).toEqual(['a'])
    const answer = await scoped.semantic({ requestId: 2, query: 'Ankerwort', scope })
    expect(answer.semantic).toBe('complete')
    expect(answer.literature!.coverage.total).toBe(2)
    expect(embed).toHaveBeenCalledTimes(1)
    const titles = await scoped.query({ requestId: 3, query: 'Titel', scope })
    expect(titles.literature!.works).toEqual([])
  })

  it('searches the library and one work without entries', async () => {
    const { db, runtime } = await setup({ a: ['Ankerwort hier'], b: ['Ankerwort dort'] })
    const scoped = createScopedSearch(db, runtime)
    const library = await scoped.semantic({
      requestId: 1,
      query: 'Titel a',
      scope: { kind: 'library' }
    })
    expect(library).toMatchObject({ results: [], dossiers: [] })
    expect(library.literature!.works[0].hits[0].field).toBe('title')
    const work = await scoped.query({
      requestId: 2,
      query: 'Ankerwort',
      scope: { kind: 'work', workId: 'b' }
    })
    expect(work.literature!.works.map((w) => w.id)).toEqual(['b'])
    const gone = await scoped.query({
      requestId: 3,
      query: 'Ankerwort',
      scope: { kind: 'work', workId: 'weg' }
    })
    expect(gone.literature).toMatchObject({ works: [], coverage: { total: 0 } })
  })

  it('keeps the dossier hits when the literature search fails', async () => {
    const { db, runtime } = await setup({ a: ['Ankerwort hier'] })
    const id = dossier(db)
    new LiteratureLinkRepository(db).link('a', { kind: 'dossier', id })
    db.exec('DROP TABLE literature_index_text')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const scope = { kind: 'dossier' as const, dossierId: id }
    const answer = await createScopedSearch(db, runtime).semantic({
      requestId: 1,
      query: 'Ankerwort',
      scope
    })
    expect(answer.semantic).toBe('error')
    expect(answer.literature).toMatchObject({ works: [], coverage: { total: 1 } })
    vi.restoreAllMocks()
  })

  it('lets every scope supersede only its own older requests', () => {
    const tracker = new SemanticRequestTracker()
    const library = tracker.begin(1, 1, { kind: 'library' })
    const work = tracker.begin(1, 2, { kind: 'work', workId: 'a' })
    const all = tracker.begin(1, 3)
    expect([library(), work(), all()]).toEqual([false, false, false])
    tracker.begin(1, 4, { kind: 'library' })
    expect([library(), work(), all()]).toEqual([true, false, false])
  })
})

describe('races across an await', () => {
  async function dossierWithEntry() {
    const context = await setup({ a: ['Ankerwort hier'] })
    const { db } = context
    const docs = new Map<string, unknown>()
    addIndexedSession(db, docs, { id: 's1' }, [{ text: 'Ankerwort in der Sitzung' }])
    addIndexedSession(db, docs, { id: 's2' }, [{ text: 'Ankerwort im Gespräch' }])
    indexAll(createIndexService(db, docs))
    const id = dossier(db)
    const assign = db.prepare(
      "INSERT INTO session_dossiers (session_id, dossier_id, assigned_at) VALUES (?, ?, datetime('now'))"
    )
    assign.run('s1', id)
    assign.run('s2', id)
    new LiteratureLinkRepository(db).link('a', { kind: 'dossier', id })
    const remove = (): void => {
      db.prepare("UPDATE sessions SET deleting_at = datetime('now') WHERE id = 's1'").run()
      db.prepare("DELETE FROM session_dossiers WHERE session_id = 's2'").run()
    }
    return { ...context, remove, scope: { kind: 'dossier' as const, dossierId: id } }
  }

  it('drops entries deleted or unassigned while the exact literature search runs', async () => {
    const { db, runtime, scope, remove } = await dossierWithEntry()
    const input = { requestId: 1, query: 'Ankerwort', scope }
    const scoped = createScopedSearch(db, runtime)
    expect((await scoped.query(input)).results).toHaveLength(2)
    const pending = scoped.query(input)
    remove()
    expect((await pending).results).toEqual([])
  })

  it('drops entries deleted or unassigned while the literature is scored', async () => {
    const { db, store, runtime, scope, remove } = await dossierWithEntry()
    const score = store.score.bind(store)
    vi.spyOn(store, 'score').mockImplementation(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      remove()
      return score(...args)
    })
    const answer = await createScopedSearch(db, runtime).semantic({
      requestId: 1,
      query: 'Ankerwort',
      scope
    })
    expect(answer.results).toEqual([])
  })

  it('does not report complete when the vectors were released meanwhile', async () => {
    const { db, store, semantic } = await setup({ a: ['Ankerwort hier'] })
    let reason: 'processing' | null = null
    const search = new LiteratureSearch({
      db,
      semantic: { ...semantic, getState: () => ({ phase: 'stopped', reason }) }
    })
    const score = store.score.bind(store)
    vi.spyOn(store, 'score').mockImplementation(async (...args) => {
      reason = 'processing'
      store.release()
      return score(...args)
    })
    const answer = await search.findAll('Ankerwort', options())
    expect(answer.semantic).toBe('unavailable-processing')
    expect(answer.literature.works).toHaveLength(1)
  })
})
