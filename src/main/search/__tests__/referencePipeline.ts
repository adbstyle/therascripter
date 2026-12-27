import { expect } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'
import { SearchWorker } from '../SearchWorker'
import { SearchIndexService } from '../SearchIndexService'
import { SearchService } from '../SearchService'
import { VectorStore } from '../VectorStore'
import { findExactCandidates, parseQuery } from '../exactSearch'
import type { SearchModelInfo } from '../searchModel'
import { SearchIndexRepository, SEARCH_SORT_DAY } from '../../db/repositories/SearchIndexRepository'
import { MODEL_DEFINITIONS } from '../../../shared/model-catalog'
import {
  SEARCH_LITERATURE_HITS_PER_WORK,
  SEARCH_LITERATURE_MAX_SEMANTIC_WORKS,
  SEARCH_LITERATURE_MAX_WORKS,
  SEARCH_LITERATURE_THRESHOLD,
  SEARCH_SEMANTIC_THRESHOLD
} from '../../../shared/search-config'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { readFixtureDocs } from './chunker-fixture-docs'
import { indexAll, insertSession } from './helpers'
import { addWorkAt } from './literatureHelpers'
import { LiteratureIndex } from '../LiteratureIndex'
import { LiteratureVectorStore } from '../LiteratureVectorStore'
import { LiteratureSearch } from '../LiteratureSearch'
import { literatureBm25, scanLiterature, type LiteratureScanHit } from '../literatureExact'
import { queryWords } from '../exactSearch'
import { LiteratureIndexRepository } from '../../db/repositories/LiteratureIndexRepository'
import {
  loadQueries,
  productionDocuments,
  unitIdsByPosition,
  type QualityReport,
  type ReferenceRun,
  type ReferenceSection
} from './referenceSet'

// Gemeinsamer Lauf der Messungen mit echtem Modell (Referenz-Set #209,
// Fachliteratur #276): Fixtures → Datei-DB → Textphase → SearchWorker →
// Vektorphase → Abschnitte, Kosinuswerte und exakte Treffer jeder Anfrage.
// Die vi.mock-Aufrufe stehen in jeder Testdatei (vitest zieht sie pro Datei hoch).

const SCRIPT = join(__dirname, '..', '..', '..', '..', 'python_sidecar', 'search_service.py')
const GiB = 1024 ** 3

/** Das Suchmodell des Katalogs im angegebenen Ordner. */
export function searchModelAt(dir: string): SearchModelInfo {
  const entry = MODEL_DEFINITIONS.find((m) => m.group === 'search')!
  return { dir, modelId: entry.id, ...entry.embedding! }
}

export interface PipelineOptions {
  referenceDir: string
  python: string
  model: SearchModelInfo
}

export interface PipelineResult {
  run: ReferenceRun
  log: string[]
}

/** «# a1 | Sandra Meier | Sitzung 1 | 2026-03-04» → Titel und Datum. */
export function headerOf(path: string): { title: string; date: string } {
  const header = readFileSync(path, 'utf-8').split('\n')[0].replace(/^#\s*/, '')
  const parts = header.split(' | ')
  return { title: parts[parts.length - 2], date: parts[parts.length - 1] }
}

/** Ein vollständiger Lauf in einem frischen Suchprozess und einer frischen Datei-DB. */
export async function runPipeline(
  label: string,
  { referenceDir, python, model }: PipelineOptions
): Promise<PipelineResult> {
  const log: string[] = []
  const dir = mkdtempSync(join(tmpdir(), 'therascript-reference-set-'))
  const db = new Database(join(dir, 'therascript.db'))
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  applyTestSchema(db)
  const worker = new SearchWorker({
    resolveModel: () => model,
    resolveCommand: () => ({ bin: python, args: [SCRIPT] }),
    isProcessingActive: () => false
  })
  try {
    const fixtureDocs = readFixtureDocs(referenceDir)
    const docs = new Map<string, unknown>()
    for (const doc of fixtureDocs) {
      const folder = doc.type === 'pdf' ? 'reports' : 'sessions'
      const { title, date } = headerOf(join(referenceDir, folder, `${doc.id}.txt`))
      insertSession(db, {
        id: doc.id,
        type: doc.type,
        title,
        createdAt: `${date}T09:00:00.000Z`,
        documentDate: doc.type === 'pdf' ? date : null
      })
      docs.set(`/docs/${doc.id}.json`, doc.document)
    }

    const store = new VectorStore(db)
    const index = new SearchIndexService(db, {
      now: () => Date.parse('2026-11-14T00:00:00.000Z'),
      readDocument: (path) => docs.get(path),
      statDocument: () => null,
      vectors: {
        resolveModel: () => model,
        isProcessingActive: () => false,
        embedDocuments: (texts) => worker.embedDocuments(texts),
        onSessionVectorsChanged: (id) => store.refreshSession(id)
      }
    })
    const service = new SearchService(db, {
      semantic: {
        embedQuery: (text) => worker.embedQuery(text),
        getState: () => worker.getState(),
        store,
        resolveModel: () => model
      }
    })

    let t = performance.now()
    const indexed = indexAll(index)
    log.push(`${label}: Textphase ${indexed} Dokumente in ${(performance.now() - t).toFixed(0)} ms`)
    t = performance.now()
    await worker.ensureStarted('warmup')
    log.push(`${label}: Suchprozess bereit nach ${(performance.now() - t).toFixed(0)} ms`)
    t = performance.now()
    const vectorized = await index.runVectorPhaseToEnd()
    const vecChunks = (
      db.prepare('SELECT COUNT(*) AS n FROM search_chunks WHERE vec IS NOT NULL').get() as {
        n: number
      }
    ).n
    log.push(
      `${label}: Vektorphase ${vectorized} Dokumente, ${vecChunks} Abschnitte in ${(performance.now() - t).toFixed(0)} ms`
    )
    expect(vectorized).toBe(fixtureDocs.length)

    // Abschnitte der aktiven Generation → Unit-IDs des Referenz-Sets
    const repo = new SearchIndexRepository(db)
    const sections: ReferenceSection[] = []
    for (const doc of fixtureDocs) {
      const unitIds = unitIdsByPosition(doc.id, doc.document, doc.type)
      for (const chunk of repo.findActiveChunks(doc.id)) {
        sections.push({
          chunkId: chunk.id,
          sessionId: chunk.sessionId,
          field: chunk.field,
          ord: chunk.ord,
          paraFrom: chunk.paraFrom,
          paraTo: chunk.paraTo,
          units: chunk.units.map((u) => {
            const id = unitIds.get(`${u.p}:${u.s}`)
            if (!id) throw new Error(`Unit ${doc.id} p=${u.p} s=${u.s} ohne ID`)
            return id
          })
        })
      }
    }
    const sortDays = Object.fromEntries(
      (
        db.prepare(`SELECT s.id, ${SEARCH_SORT_DAY} AS d FROM sessions s`).all() as Array<{
          id: string
          d: string
        }>
      ).map((r) => [r.id, r.d])
    )

    const position = new Map(sections.map((s, i) => [s.chunkId, i]))
    const queries: ReferenceRun['queries'] = []
    t = performance.now()
    for (const q of loadQueries(referenceDir)) {
      const scored = await service.rankChunks(q.text, { threshold: null })
      const cosines = new Array<number>(sections.length).fill(Number.NEGATIVE_INFINITY)
      for (const c of scored) cosines[position.get(c.chunkId)!] = c.cosine
      // Text und Zusammenfassung haben einen Kosinus, Titel keinen (nur exakte Suche)
      sections.forEach((s, i) =>
        expect(Number.isFinite(cosines[i]), `${q.id} ${s.field}`).toBe(s.field !== 'title')
      )
      const exact = findExactCandidates(db, parseQuery(q.text)).candidates.map((c) => ({
        chunkId: c.chunkId,
        bm25: c.exact!.bm25
      }))
      queries.push({ id: q.id, type: q.type, text: q.text, cosines, exact })
    }
    log.push(`${label}: ${queries.length} Anfragen in ${(performance.now() - t).toFixed(0)} ms`)
    log.push(
      `${label}: phys_footprint Suchprozess zuletzt ${((worker.footprint.last ?? 0) / GiB).toFixed(2)} GiB, Spitze ${(worker.footprint.peak / GiB).toFixed(2)} GiB`
    )
    const run: ReferenceRun = { sections, sortDays, queries }

    // Die Produktiv-Rangfolge der Auswertung ist die von SearchService.semantic
    for (const threshold of [SEARCH_SEMANTIC_THRESHOLD, 0.65, 0.75]) {
      const real = new SearchService(db, {
        semantic: {
          embedQuery: (text) => worker.embedQuery(text),
          getState: () => worker.getState(),
          store,
          resolveModel: () => model,
          threshold
        }
      })
      for (const q of queries) {
        const result = await real.semantic({ requestId: 1, query: q.text, scope: { kind: 'all' } })
        expect(result.semantic).toBe('complete')
        const shape = (field: string, kind: string, focus: unknown): string => {
          const f = focus as { paraFrom?: number; paraTo?: number }
          return `${field}/${kind}/${f.paraFrom ?? '-'}-${f.paraTo ?? '-'}`
        }
        const got = result.results.map(
          (d) => `${d.id}:${d.hits.map((h) => shape(h.field, h.kind, h.focus)).join(',')}`
        )
        const want = productionDocuments(run, q, threshold).map(
          (d) =>
            `${d.sessionId}:${d.hits.map((h) => shape(h.field, h.kind, { paraFrom: h.paraFrom ?? undefined, paraTo: h.paraTo ?? undefined })).join(',')}`
        )
        expect(got, `${q.id} bei T=${threshold}`).toEqual(want)
      }
    }
    log.push(
      `${label}: Produktiv-Rangfolge = SearchService.semantic (T ${[SEARCH_SEMANTIC_THRESHOLD, 0.65, 0.75].join(' / ')})`
    )
    return { run, log }
  } finally {
    await worker.stop('test')
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Stand-in for the search process in tests without the model. */
export interface Embedder {
  embedDocuments: (texts: string[]) => Promise<Float32Array[]>
  embedQuery: (text: string) => Promise<Float32Array>
}

/** The page texts of a reference article: one paragraph per page. */
export function pageTexts(document: unknown): string[] {
  const doc = document as { content: Array<{ content?: Array<{ text?: string }> }> }
  return doc.content.map((p) => (p.content ?? []).map((n) => n.text ?? '').join(''))
}

/**
 * The same run for Fachliteratur (#282), with the code that ships: each article
 * is a work (one page = one part), then text phase and vector phase of
 * `LiteratureIndex`, the vector store and the exact scan.
 */
export async function runLiteraturePipeline(
  label: string,
  { referenceDir, python, model }: PipelineOptions,
  embedder?: Embedder
): Promise<PipelineResult> {
  const log: string[] = []
  const dir = mkdtempSync(join(tmpdir(), 'therascript-literature-set-'))
  const db = new Database(join(dir, 'therascript.db'))
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  applyTestSchema(db)
  const worker = embedder
    ? null
    : new SearchWorker({
        resolveModel: () => model,
        resolveCommand: () => ({ bin: python, args: [SCRIPT] }),
        isProcessingActive: () => false
      })
  const { embedDocuments, embedQuery } = embedder ?? {
    embedDocuments: (texts: string[]) => worker!.embedDocuments(texts),
    embedQuery: (text: string) => worker!.embedQuery(text)
  }
  try {
    const docs = readFixtureDocs(referenceDir)
    const sortDays: ReferenceRun['sortDays'] = {}
    for (const doc of docs) {
      const { title, date } = headerOf(join(referenceDir, 'reports', `${doc.id}.txt`))
      sortDays[doc.id] = `${date}T09:00:00.000Z`
      addWorkAt(db, doc.id, title, pageTexts(doc.document), new Date(sortDays[doc.id]))
    }

    const repo = new LiteratureIndexRepository(db)
    const store = new LiteratureVectorStore(db)
    const index = new LiteratureIndex({
      db,
      repo,
      resolveModel: () => model,
      embedDocuments,
      lastUserSearchAt: () => Number.NEGATIVE_INFINITY,
      onVectorsChanged: (id) => store.refreshSession(id),
      onChanged: () => {}
    })
    let t = performance.now()
    while (index.textSlice(() => true));
    log.push(`${label}: Textphase ${docs.length} Werke in ${(performance.now() - t).toFixed(0)} ms`)
    t = performance.now()
    await worker?.ensureStarted('warmup')
    let vectorized = 0
    for (;;) {
      const outcome = await index.vectorStep(() => false)
      if (outcome !== 'done') {
        expect(outcome).toBe('idle')
        break
      }
      vectorized++
    }
    log.push(
      `${label}: Vektorphase ${vectorized} Abschnitte in ${(performance.now() - t).toFixed(0)} ms`
    )

    const sections: ReferenceSection[] = []
    const chunkIdOf = new Map<string, number>()
    const scans = docs.map((doc, slot) => {
      const data = repo.scanData(doc.id)!
      const unitIds = unitIdsByPosition(doc.id, doc.document, 'pdf')
      repo.sections(data.indexId).forEach((section, ord) => {
        const chunkId = slot * 1_000_000 + ord
        chunkIdOf.set(`${doc.id}:${ord}`, chunkId)
        sections.push({
          chunkId,
          sessionId: doc.id,
          field: 'body',
          ord,
          paraFrom: section.units[0][0],
          paraTo: section.units[section.units.length - 1][0],
          units: section.units.map(([p, s]) => {
            const id = unitIds.get(`${p}:${s}`)
            if (!id) throw new Error(`Unit ${doc.id} p=${p} s=${s} ohne ID`)
            return id
          })
        })
      })
      return { id: doc.id, ...data }
    })
    expect(vectorized).toBe(sections.length)

    await store.load(model.modelId)
    const position = new Map(sections.map((s, i) => [s.chunkId, i]))
    const queries: ReferenceRun['queries'] = []
    t = performance.now()
    for (const q of loadQueries(referenceDir)) {
      const scored = await store.score(await embedQuery(q.text), { threshold: null })
      const cosines = new Array<number>(sections.length).fill(Number.NEGATIVE_INFINITY)
      for (const c of scored) {
        cosines[position.get(chunkIdOf.get(`${c.sessionId}:${c.ord}`)!)!] = c.cosine
      }
      queries.push({
        id: q.id,
        type: q.type,
        text: q.text,
        cosines,
        exact: exactOfWorks(q.text, scans, chunkIdOf)
      })
    }
    log.push(`${label}: ${queries.length} Anfragen in ${(performance.now() - t).toFixed(0)} ms`)
    const run: ReferenceRun = { overlapByUnit: true, sections, sortDays, queries }

    // The ranking of the evaluation is the one of LiteratureSearch
    const search = new LiteratureSearch({
      db,
      semantic: {
        embedQuery,
        getState: () => ({ phase: 'ready', reason: null }),
        resolveModel: () => model,
        store
      }
    })
    for (const q of queries) {
      const { literature } = await search.findAll(q.text, {
        workIds: null,
        titles: false,
        perWork: SEARCH_LITERATURE_HITS_PER_WORK,
        maxWorks: SEARCH_LITERATURE_MAX_WORKS,
        maxSemanticWorks: SEARCH_LITERATURE_MAX_SEMANTIC_WORKS,
        threshold: SEARCH_LITERATURE_THRESHOLD
      })
      expect(
        literature.works.map((w) => `${w.id}:${w.hits.map((h) => h.kind).join(',')}`),
        q.id
      ).toEqual(
        productionDocuments(run, q, SEARCH_LITERATURE_THRESHOLD).map(
          (d) => `${d.sessionId}:${d.hits.map((h) => h.kind).join(',')}`
        )
      )
    }
    log.push(`${label}: Produktiv-Rangfolge = LiteratureSearch`)
    return { run, log }
  } finally {
    await worker?.stop('test')
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Exact candidates over all works, with BM25 as `LiteratureSearch` computes it. */
function exactOfWorks(
  query: string,
  works: Array<{ id: string; norm: Buffer; offsets: Uint32Array }>,
  chunkIdOf: Map<string, number>
): Array<{ chunkId: number; bm25: number }> {
  const terms = queryWords(query).map((t) => Buffer.from(t, 'utf-8'))
  const df = terms.map(() => 0)
  let count = 0
  let length = 0
  const hits: Array<{ chunkId: number; hit: LiteratureScanHit; size: number }> = []
  for (const { id, norm, offsets } of works) {
    const scan = scanLiterature(norm, offsets, terms)
    count += scan.count
    length += scan.length
    scan.df.forEach((n, i) => (df[i] += n))
    for (const hit of scan.hits) {
      const size = offsets[hit.ord + 1] - offsets[hit.ord]
      hits.push({ chunkId: chunkIdOf.get(`${id}:${hit.ord}`)!, hit, size })
    }
  }
  const stats = { df, count, avgLength: count ? length / count : 0 }
  return hits.map(({ chunkId, hit, size }) => ({
    chunkId,
    bm25: literatureBm25(hit.tf, size, stats)
  }))
}

export const f2 = (x: number): string => x.toFixed(3)
export const ci = (c: [number, number]): string => `${f2(c[0])}–${f2(c[1])}`

export function describeReport(report: QualityReport, criterion = ' — AK 13'): string[] {
  const s = report.semantic
  const p = report.production
  return [
    `nDCG@10 (Bedeutung, vor der Schwelle${criterion}): ${f2(s.ndcg10)} (95 %-CI ${ci(s.ci95)}), n = ${s.n}`,
    `Hit@5: ${f2(s.hit5)} (95 %-CI ${ci(s.hit5Ci95)}) · Unit-Recall@10: ${f2(s.unitRecall10)} · Neg-AUC: ${s.negAuc === null ? '–' : f2(s.negAuc)}`,
    `je Anfrageart: ${Object.entries(s.byType)
      .map(([t, v]) => `${t} ${f2(v.ndcg10)} (${v.n})`)
      .join(' · ')}`,
    `exakte zuerst, ungruppiert, vor der Schwelle: ${f2(report.exactFirstUngrouped.ndcg10)} (95 %-CI ${ci(report.exactFirstUngrouped.ci95)})`,
    `Produktiv-Rangfolge (exakte zuerst, Schwelle ${p.threshold.toFixed(2)}, gruppiert, Fundstellen): nDCG@10 ${f2(p.ndcg10)} (95 %-CI ${ci(p.ci95)}), Hit@5 ${f2(p.hit5)} (95 %-CI ${ci(p.hit5Ci95)})`,
    `  je Anfrageart: ${Object.entries(p.byType)
      .map(([t, v]) => `${t} ${f2(v.ndcg10)}`)
      .join(' · ')}`
  ]
}
