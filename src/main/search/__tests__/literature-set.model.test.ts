// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { SEARCH_LITERATURE_THRESHOLD } from '../../../shared/search-config'
import { ci, describeReport, f2, runLiteraturePipeline, searchModelAt } from './referencePipeline'
import type { PipelineResult } from './referencePipeline'
import {
  evaluateRun,
  fmean,
  loadQrels,
  loadQueries,
  queryMetrics,
  sectionGrades,
  semanticRanking,
  type QualityReport,
  type ReferenceRun
} from './referenceSet'
import {
  DEFAULT_LITERATURE_DIR,
  LITERATURE_LANGUAGES,
  LITERATURE_TARGETS,
  literatureVerdict,
  loadArticleLanguages,
  loadQrelVariants,
  loadQueryLanguages,
  queriesOfLanguage,
  sectionsOfLanguage,
  targetFromCi,
  type Language
} from './literatureSet'

// Güte der Suche auf deutscher und englischer Fachliteratur (Spike #276, #282)
// mit dem ausgelieferten Code (runLiteraturePipeline). Alle Artikel bilden
// EINEN Bestand, jede Rangfolge läuft über alle. Ausgewertet wird je Sprache
// der Anfragen.
//
// Läuft nur über `npm run test:literature-quality` (setzt
// THERASCRIPT_LITERATURE_QUALITY=1) mit THERASCRIPT_SEARCH_MODEL_DIR und
// THERASCRIPT_SEARCH_PYTHON; in `npm test` skip. Fehlt etwas: rot mit Meldung.
// Optional THERASCRIPT_LITERATURE_QUALITY_OUT=<datei.json>: Ergebnis zum
// Archivieren (ohne Texte); THERASCRIPT_LITERATURE_RUN_OUT=<run.json>: die
// ganzen Messdaten für `scripts/search-calibrate.ts --set literature`.

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))
vi.mock('../../utils/ipc-helpers', () => ({ sendToRenderer: vi.fn() }))
vi.mock('../../services/ModelDownloadService', () => ({
  getActiveModelId: vi.fn().mockReturnValue('x'),
  getModelById: vi.fn().mockReturnValue({ id: 'x', label: 'x', sha256: '0'.repeat(64) })
}))
vi.mock('../../services/SettingsService', () => ({ getSettings: () => ({ get: () => ({}) }) }))

const MODEL_DIR = process.env.THERASCRIPT_SEARCH_MODEL_DIR
const PYTHON = process.env.THERASCRIPT_SEARCH_PYTHON
const DIR = process.env.THERASCRIPT_LITERATURE_REFERENCE_DIR ?? DEFAULT_LITERATURE_DIR
const REQUESTED = process.env.THERASCRIPT_LITERATURE_QUALITY === '1'
const MISSING = [
  !MODEL_DIR && 'THERASCRIPT_SEARCH_MODEL_DIR',
  !PYTHON && 'THERASCRIPT_SEARCH_PYTHON',
  ...['articles.json', 'queries.jsonl', 'qrels.jsonl'].map(
    (file) => !existsSync(join(DIR, file)) && join(DIR, file)
  )
].filter(Boolean)

/** Anteil deutscher Abschnitte in den Top 10 (Bedeutung), Mittel über die Anfragen. */
function germanShare(run: ReferenceRun, articles: Map<string, Language>): number {
  const sessionOf = new Map(run.sections.map((s) => [s.chunkId, s.sessionId]))
  return fmean(
    run.queries.map((q) => {
      const top = semanticRanking(run, q).slice(0, 10)
      return top.filter((r) => articles.get(sessionOf.get(r.chunkId)!) === 'de').length / top.length
    })
  )
}

/** Je Anfrage: nDCG@10 (nur mit Urteilen) und die Top 10 als `<Artikel>#<Abschnitt>`. */
function perQuery(
  run: ReferenceRun,
  qrels: Map<string, Map<string, number>>,
  languages: Map<string, Language>
): unknown[] {
  const sections = new Map(run.sections.map((s) => [s.chunkId, s]))
  return run.queries.map((q) => {
    const ranking = semanticRanking(run, q)
    const rels = qrels.get(q.id)
    return {
      id: q.id,
      language: languages.get(q.id),
      type: q.type,
      ndcg10: rels
        ? queryMetrics(
            ranking.map((r) => r.chunkId),
            sectionGrades(run, rels),
            rels,
            (id) => sections.get(id)!.units
          ).ndcg10
        : null,
      top10: ranking.slice(0, 10).map((r) => {
        const s = sections.get(r.chunkId)!
        return { section: `${s.sessionId}#${String(s.ord).padStart(3, '0')}`, cosine: r.cosine }
      })
    }
  })
}

if (!REQUESTED || MISSING.length > 0) {
  describe('search quality on specialist literature', () => {
    if (!REQUESTED) {
      it.skip('übersprungen — nur über npm run test:literature-quality', () => {})
    } else {
      it('needs the search model, Python and the literature set', () => {
        throw new Error(`Messung angefordert, aber es fehlt: ${MISSING.join(', ')}`)
      })
    }
  })
} else {
  describe('search quality on specialist literature (real model)', () => {
    const qrels = loadQrels(DIR)
    const queries = loadQueries(DIR)
    const languages = loadQueryLanguages(DIR)
    const articles = loadArticleLanguages(DIR)
    const options = {
      referenceDir: DIR,
      python: PYTHON!,
      model: searchModelAt(MODEL_DIR!)
    }
    const out: string[] = []
    let first: PipelineResult
    const reports = {} as Record<Language, QualityReport>

    const evaluate = (run: ReferenceRun, language: Language): QualityReport =>
      evaluateRun(queriesOfLanguage(run, languages, language), qrels, SEARCH_LITERATURE_THRESHOLD)

    beforeAll(async () => {
      first = await runLiteraturePipeline('Lauf 1', options)
      out.push(...first.log)
      const runFile = process.env.THERASCRIPT_LITERATURE_RUN_OUT
      if (runFile) {
        // Ids and numbers only, no texts of queries
        const queries = first.run.queries.map((q) => ({ ...q, text: '' }))
        writeFileSync(runFile, JSON.stringify({ ...first.run, queries }))
        out.push(`Messdaten: ${runFile}`)
      }
      const diagnostics = {} as Record<Language, { germanShare: number; ownLanguage: number }>
      for (const language of LITERATURE_LANGUAGES) {
        const report = (reports[language] = evaluate(first.run, language))
        const ofLanguage = queriesOfLanguage(first.run, languages, language)
        const own = evaluate(sectionsOfLanguage(first.run, articles, language), language)
        diagnostics[language] = {
          germanShare: germanShare(ofLanguage, articles),
          ownLanguage: own.semantic.ndcg10
        }
        out.push(
          '',
          `== Anfragen ${language} ==`,
          ...describeReport(report, ''),
          `Zielwert aus dieser Messung (untere CI-Grenze, abgerundet): ${targetFromCi(report.semantic.ci95).toFixed(2)}`,
          `Zur Information: Anteil deutscher Abschnitte in den Top 10: ${f2(diagnostics[language].germanShare)}`,
          `Zur Information: nDCG@10 nur über Artikel der Sprache ${language}: ${f2(diagnostics[language].ownLanguage)}`
        )
      }
      const both = evaluateRun(first.run, qrels, SEARCH_LITERATURE_THRESHOLD).semantic
      const verdict = literatureVerdict(reports.de.semantic, reports.en.semantic)
      const variants = loadQrelVariants(DIR, qrels).map(({ name, qrels: other }) => {
        const [de, en] = LITERATURE_LANGUAGES.map(
          (l) =>
            evaluateRun(
              queriesOfLanguage(first.run, languages, l),
              other,
              SEARCH_LITERATURE_THRESHOLD
            ).semantic
        )
        return { name, de: de.ndcg10, en: en.ndcg10, viable: literatureVerdict(de, en).viable }
      })
      out.push(
        '',
        `Zur Information, beide Sprachen: nDCG@10 ${f2(both.ndcg10)} (95 %-CI ${ci(both.ci95)}), n = ${both.n}`,
        `Urteil: ${JSON.stringify(verdict)}`,
        'Empfindlichkeit gegen andere Relevanzurteile:',
        ...variants.map((v) => `  ${v.name}: de ${f2(v.de)}, en ${f2(v.en)}, tragfähig ${v.viable}`)
      )
      const file = process.env.THERASCRIPT_LITERATURE_QUALITY_OUT
      if (file) {
        const summary = Object.fromEntries(
          LITERATURE_LANGUAGES.map((l) => [l, { ...reports[l], ...diagnostics[l] }])
        )
        writeFileSync(
          file,
          JSON.stringify(
            {
              model: options.model.modelId,
              verdict,
              variants,
              languages: summary,
              queries: perQuery(first.run, qrels, languages)
            },
            null,
            2
          )
        )
        out.push(`Ergebnis: ${file}`)
      }
    }, 1_800_000)

    afterAll(() => {
      console.log(`\n[Messung Fachliteratur]\n${out.join('\n')}\n`)
    })

    it('judges only known queries and units of the corpus', () => {
      const units = new Set(first.run.sections.flatMap((s) => s.units))
      for (const [q, rels] of qrels) {
        expect(languages.has(q), q).toBe(true)
        for (const u of rels.keys()) expect(units.has(u), u).toBe(true)
      }
    })

    it('has at least 50 queries per language with the same types', () => {
      const types = LITERATURE_LANGUAGES.map((language) => {
        const own = queries.filter((q) => languages.get(q.id) === language)
        expect(own.length, language).toBeGreaterThanOrEqual(50)
        const count: Record<string, number> = {}
        for (const q of own) count[q.type] = (count[q.type] ?? 0) + 1
        return count
      })
      expect(types[0]).toEqual(types[1])
    })

    for (const language of LITERATURE_LANGUAGES) {
      it(`reaches the target nDCG@10 (${language})`, () => {
        expect(reports[language].semantic.ndcg10).toBeGreaterThanOrEqual(
          LITERATURE_TARGETS[language]
        )
      })
    }

    it('repeats with the same value to two decimals in a fresh search process', async () => {
      const second = await runLiteraturePipeline('Lauf 2', options)
      out.push('', ...second.log)
      for (const language of LITERATURE_LANGUAGES) {
        const again = evaluate(second.run, language).semantic.ndcg10
        out.push(`Wiederholung ${language}: nDCG@10 ${f2(again)}`)
        expect(again.toFixed(2), language).toBe(reports[language].semantic.ndcg10.toFixed(2))
      }
    }, 1_800_000)
  })
}
