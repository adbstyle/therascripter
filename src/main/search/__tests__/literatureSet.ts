import { readFileSync } from 'fs'
import { join } from 'path'
import { TARGET_NDCG10, readJsonl, type ReferenceRun } from './referenceSet'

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

/** Zielwerte nDCG@10 je Sprache; `null`, solange nicht festgelegt (dann kein Assert). */
export const LITERATURE_TARGETS: Record<Language, number | null> = { de: null, en: null }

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
