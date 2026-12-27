import { readFileSync } from 'fs'
import { join } from 'path'
import { SEARCH_LITERATURE_HITS_IN_WORK } from '../../../shared/search-config'
import { TARGET_NDCG10, productionDocuments, readJsonl, type ReferenceRun } from './referenceSet'

/**
 * Messung der Suche auf Fachliteratur (Spike #276,
 * `tests/fixtures/search-literature/`): ein gemeinsamer Bestand deutscher und
 * englischer Artikel, Anfragen mit `language` = Sprache der Artikel, auf die
 * sie zielen. Metriken wie beim Referenz-Set (referenceSet.ts).
 */

export const DEFAULT_LITERATURE_DIR = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'tests',
  'fixtures',
  'search-literature'
)

export const LITERATURE_LANGUAGES = ['de', 'en'] as const
export type Language = (typeof LITERATURE_LANGUAGES)[number]

/**
 * Zielwerte nDCG@10 je Sprache: untere CI-Grenze der ersten Messung, abgerundet
 * (README, Entscheid des Product Owners vom 2026-12-27).
 */
export const LITERATURE_TARGETS: Record<Language, number> = { de: 0.42, en: 0.39 }

/** Ausgleich für Rundungsfehler an den Grenzen (0.9 × 0.52 ist nicht genau 0.468). */
const EPS = 1e-9

export interface LiteratureVerdict {
  viable: boolean
  /** Deutsch erreicht den Zielwert der Sitzungssuche. */
  deReachesTarget: boolean
  /** Englisch höchstens 10 % unter dem gemessenen deutschen Wert. */
  enCloseToDe: boolean
  /** Nur zur Information: Englisch höchstens 10 % unter dem Zielwert. */
  enCloseToTarget: boolean
}

export function literatureVerdict(
  de: { ndcg10: number },
  en: { ndcg10: number }
): LiteratureVerdict {
  const deReachesTarget = de.ndcg10 >= TARGET_NDCG10
  const enCloseToDe = en.ndcg10 >= 0.9 * de.ndcg10 - EPS
  return {
    viable: deReachesTarget && enCloseToDe,
    deReachesTarget,
    enCloseToDe,
    enCloseToTarget: en.ndcg10 >= 0.9 * TARGET_NDCG10 - EPS
  }
}

/** Zielwert aus einer Messung: untere CI-Grenze, auf zwei Stellen abgerundet. */
export function targetFromCi(ci95: [number, number]): number {
  return Math.floor(ci95[0] * 100 + EPS) / 100
}

/** Sprache je Anfrage-ID (`queries.jsonl`). */
export function loadQueryLanguages(dir: string): Map<string, Language> {
  return new Map(
    readJsonl<{ id: string; language: Language }>(join(dir, 'queries.jsonl')).map((q) => [
      q.id,
      q.language
    ])
  )
}

/** Sprache je Artikel-ID (`articles.json`). */
export function loadArticleLanguages(dir: string): Map<string, Language> {
  const articles = JSON.parse(readFileSync(join(dir, 'articles.json'), 'utf-8')) as Array<{
    id: string
    language: Language
  }>
  return new Map(articles.map((a) => [a.id, a.language]))
}

/** Nur die Anfragen einer Sprache; der Bestand bleibt ganz. */
export function queriesOfLanguage(
  run: ReferenceRun,
  queryLanguages: Map<string, Language>,
  language: Language
): ReferenceRun {
  return { ...run, queries: run.queries.filter((q) => queryLanguages.get(q.id) === language) }
}

/** Nur die Abschnitte der Artikel einer Sprache (samt Kosinus und exakten Treffern). */
export function sectionsOfLanguage(
  run: ReferenceRun,
  articleLanguages: Map<string, Language>,
  language: Language
): ReferenceRun {
  const keep = run.sections.map((s) => articleLanguages.get(s.sessionId) === language)
  const sections = run.sections.filter((_, i) => keep[i])
  const ids = new Set(sections.map((s) => s.chunkId))
  return {
    ...run,
    sections,
    queries: run.queries.map((q) => ({
      ...q,
      cosines: q.cosines.filter((_, i) => keep[i]),
      exact: q.exact.filter((e) => ids.has(e.chunkId))
    }))
  }
}

type Qrels = Map<string, Map<string, number>>

/**
 * Andere Fassungen der Relevanzurteile (README «Prüfung der Urteile»): Hängt das
 * Ergebnis an einzelnen strittigen Noten, weichen sie voneinander ab.
 */
export function loadQrelVariants(dir: string, qrels: Qrels): Array<{ name: string; qrels: Qrels }> {
  const from = (rows: Array<{ q: string; unit: string; grade: number }>, base?: Qrels): Qrels => {
    const out: Qrels = new Map([...(base ?? [])].map(([q, rels]) => [q, new Map(rels)]))
    for (const { q, unit, grade } of rows) {
      const rels = out.get(q) ?? new Map<string, number>()
      if (grade > 0) rels.set(unit, grade)
      else rels.delete(unit)
      if (rels.size > 0) out.set(q, rels)
      else out.delete(q)
    }
    return out
  }
  const part = (name: string): Parameters<typeof from>[0] =>
    readJsonl(join(dir, 'qrels-parts', `${name}.jsonl`))
  const onlyExact = [...qrels].flatMap(([q, rels]) =>
    [...rels].filter(([, grade]) => grade === 2).map(([unit, grade]) => ({ q, unit, grade }))
  )
  return [
    { name: 'nur erster Durchgang', qrels: from(part('durchgang-1')) },
    { name: 'nur zweiter Durchgang', qrels: from(part('durchgang-2')) },
    { name: 'mit den Noten der Gegenprobe', qrels: from(part('gegenprobe'), qrels) },
    { name: 'nur Stellen, die genau passen', qrels: from(onlyExact) }
  ]
}

export interface SingleWorkRow {
  threshold: number
  /** Pairs of query and work with a relevant passage that show one in the first ten. */
  relevantShown: number
  /** Pairs without a relevant passage that show nothing. */
  irrelevantEmpty: number
}

/**
 * The view of one work (#282): per query and work the first ten hits of that
 * work at threshold T.
 */
export function calibrateSingleWork(
  run: ReferenceRun,
  qrels: Qrels,
  thresholds: number[]
): SingleWorkRow[] {
  const works = [...new Set(run.sections.map((s) => s.sessionId))].map((id) => {
    const own = run.sections.map((s) => s.sessionId === id)
    const sections = run.sections.filter((_, i) => own[i])
    const ids = new Set(sections.map((s) => s.chunkId))
    const queries = new Map(
      run.queries.map((q) => [
        q.id,
        {
          ...q,
          cosines: q.cosines.filter((_, i) => own[i]),
          exact: q.exact.filter((e) => ids.has(e.chunkId))
        }
      ])
    )
    return { run: { ...run, sections }, queries }
  })
  return thresholds.map((threshold) => {
    let relevant = 0
    let shown = 0
    let irrelevant = 0
    let empty = 0
    for (const q of run.queries) {
      const rels = qrels.get(q.id)
      if (!rels) continue
      for (const work of works) {
        const units = new Map(work.run.sections.map((s) => [s.chunkId, s.units]))
        const isRelevant = (chunkId: number): boolean =>
          units.get(chunkId)!.some((u) => rels.has(u))
        const hits = productionDocuments(
          work.run,
          work.queries.get(q.id)!,
          threshold,
          SEARCH_LITERATURE_HITS_IN_WORK
        ).flatMap((d) => d.hits.map((h) => h.primary.chunkId))
        if (work.run.sections.some((s) => isRelevant(s.chunkId))) {
          relevant++
          if (hits.some(isRelevant)) shown++
        } else {
          irrelevant++
          if (hits.length === 0) empty++
        }
      }
    }
    return {
      threshold,
      relevantShown: relevant ? shown / relevant : 0,
      irrelevantEmpty: irrelevant ? empty / irrelevant : 0
    }
  })
}

export function singleWorkTable(rows: SingleWorkRow[]): string {
  const pct = (x: number): string => `${Math.round(x * 100)} %`
  return [
    '| T | one work: relevant passage in the first ten | one work without a relevant passage: nothing shown |',
    '|---|---|---|',
    ...rows.map(
      (r) => `| ${r.threshold.toFixed(2)} | ${pct(r.relevantShown)} | ${pct(r.irrelevantEmpty)} |`
    )
  ].join('\n')
}
