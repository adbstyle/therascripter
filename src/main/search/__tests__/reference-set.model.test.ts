// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { SEARCH_SEMANTIC_THRESHOLD } from '../../../shared/search-config'
import { ci, describeReport, f2, runPipeline, searchModelAt } from './referencePipeline'
import type { PipelineResult } from './referencePipeline'
import {
  DEFAULT_REFERENCE_DIR,
  TARGET_NDCG10,
  calibrate,
  calibrationTable,
  defaultThresholds,
  evaluateRun,
  loadQrels,
  semanticRanking,
  sectionGrades,
  queryMetrics,
  type QualityReport,
  type ReferenceRun
} from './referenceSet'

// Abnahmetest der Suche (#209 AK 13, AK 6) gegen das fiktive Referenz-Set
// (tests/fixtures/search-reference, Spike #208) mit den ECHTEN Bausteinen:
// Fixtures → TipTap-Dokumente, wie die App sie nach der Pseudonymisierung
// speichert (ein Absatz pro Beitrag, Sprecher- und Zeit-Knoten, Chips mit
// `original`) → Datei-DB mit den echten Repositories → Textphase → echter
// SearchWorker mit search_service.py → Vektorphase (int8) → für jede
// Anfrage `SearchService.rankChunks` (vor der Schwelle) und die exakten
// Treffer der App → Abbildung der Abschnitte auf die Unit-IDs des Sets →
// Metriken wie scripts/search-spike.py (referenceSet.ts, Port geprüft in
// referenceMetrics.test.ts).
//
// Läuft nur mit
//   THERASCRIPT_SEARCH_MODEL_DIR=<entpacktes Artefakt>
//   THERASCRIPT_SEARCH_PYTHON=<python3 mit torch, tokenizers, safetensors>
// und nur über `npm run test:search-quality` (setzt THERASCRIPT_SEARCH_QUALITY=1);
// in `npm test` skip, nie in der CI. Über das npm-Skript ohne Modell oder
// Python: rot mit Meldung (kein falsches Grün durch «übersprungen»).
// Optional THERASCRIPT_SEARCH_QUALITY_OUT=<datei.json>: Messdaten für
// scripts/search-calibrate.ts; ohne bleibt nichts liegen (temporäre DBs werden gelöscht).

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))
vi.mock('../../utils/ipc-helpers', () => ({ sendToRenderer: vi.fn() }))
vi.mock('../../services/ModelDownloadService', () => ({
  getActiveModelId: vi.fn().mockReturnValue('x'),
  getModelById: vi.fn().mockReturnValue({ id: 'x', label: 'x', sha256: '0'.repeat(64) })
}))
vi.mock('../../services/SettingsService', () => ({ getSettings: () => ({ get: () => ({}) }) }))

const MODEL_DIR = process.env.THERASCRIPT_SEARCH_MODEL_DIR
const PYTHON = process.env.THERASCRIPT_SEARCH_PYTHON
const REFERENCE_DIR = process.env.THERASCRIPT_SEARCH_REFERENCE_DIR ?? DEFAULT_REFERENCE_DIR
/** Nur über `npm run test:search-quality` — nie in `npm test`, auch mit gesetztem Modell. */
const REQUESTED = process.env.THERASCRIPT_SEARCH_QUALITY === '1'
const ENABLED =
  REQUESTED && !!MODEL_DIR && !!PYTHON && existsSync(join(REFERENCE_DIR, 'queries.jsonl'))

/** Messwert des Spikes (sentence-transformers, bf16) — Abweichung > 0.02 ist zu erklären. */
const SPIKE_NDCG10 = 0.5697
/** Vergleich mit den Ergebnissen pro Anfrage des Spikes (Ursachensuche bei Abweichungen). */
function compareWithSpike(run: ReferenceRun, qrels: Map<string, Map<string, number>>): string[] {
  const path = join(REFERENCE_DIR, 'results', 'quality-run1.json')
  if (!existsSync(path)) return []
  const spike = JSON.parse(readFileSync(path, 'utf-8')) as {
    per_query: Array<{ id: string; judged: boolean; ndcg10?: number; top3: string[] }>
  }
  const byId = new Map(spike.per_query.map((q) => [q.id, q]))
  const spikeId = new Map(
    run.sections
      .filter((s) => s.field === 'body')
      .map((s) => [s.chunkId, `${s.sessionId}#${String(s.ord).padStart(3, '0')}`])
  )
  const unitsOf = new Map(run.sections.map((s) => [s.chunkId, s.units]))
  let sameTop1 = 0
  let sameTop3 = 0
  const diffs: Array<{ id: string; d: number }> = []
  for (const q of run.queries) {
    const s = byId.get(q.id)
    if (!s) continue
    const top = semanticRanking(run, q).map((r) => spikeId.get(r.chunkId)!)
    if (top[0] === s.top3[0]) sameTop1++
    if (top.slice(0, 3).join() === s.top3.join()) sameTop3++
    const rels = qrels.get(q.id)
    if (!s.judged || !rels) continue
    const ndcg = queryMetrics(
      semanticRanking(run, q).map((r) => r.chunkId),
      sectionGrades(run, rels),
      rels,
      (id) => unitsOf.get(id) ?? []
    ).ndcg10
    diffs.push({ id: q.id, d: ndcg - s.ndcg10! })
  }
  diffs.sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
  return [
    `gleicher bester Abschnitt wie im Spike: ${sameTop1}/${run.queries.length}, gleiche Top 3: ${sameTop3}/${run.queries.length}`,
    `grösste Abweichungen nDCG@10 pro Anfrage: ${diffs
      .slice(0, 5)
      .map((x) => `${x.id} ${x.d >= 0 ? '+' : ''}${x.d.toFixed(3)}`)
      .join(', ')}`
  ]
}

if (!ENABLED) {
  describe('search acceptance test against the reference set', () => {
    if (!REQUESTED) {
      it.skip('übersprungen — nur über npm run test:search-quality', () => {})
    } else {
      it('needs the search model and Python (tests/fixtures/search-reference/README.md)', () => {
        const missing = [
          !MODEL_DIR && 'THERASCRIPT_SEARCH_MODEL_DIR',
          !PYTHON && 'THERASCRIPT_SEARCH_PYTHON',
          !existsSync(join(REFERENCE_DIR, 'queries.jsonl')) && `Referenz-Set unter ${REFERENCE_DIR}`
        ].filter(Boolean)
        throw new Error(
          `Abnahmetest angefordert, aber es fehlt: ${missing.join(', ')} — siehe README des Referenz-Sets, «Abnahme der Implementierung»`
        )
      })
    }
  })
} else {
  const options = (): Parameters<typeof runPipeline>[1] => ({
    referenceDir: REFERENCE_DIR,
    python: PYTHON!,
    model: searchModelAt(MODEL_DIR!)
  })
  describe('search acceptance test against the reference set (real model)', () => {
    const qrels = loadQrels(REFERENCE_DIR)
    const out: string[] = []
    let first: PipelineResult
    let report: QualityReport

    beforeAll(async () => {
      first = await runPipeline('Lauf 1', options())
      out.push(...first.log)
      report = evaluateRun(first.run, qrels, SEARCH_SEMANTIC_THRESHOLD)
      out.push('', ...describeReport(report), ...compareWithSpike(first.run, qrels))
    }, 600_000)

    afterAll(() => {
      console.log(`\n[Abnahme Referenz-Set]\n${out.join('\n')}\n`)
    })

    it('maps the stored sections onto the units of the reference set', () => {
      const body = first.run.sections.filter((s) => s.field === 'body')
      expect(body).toHaveLength(148)
      const units = new Set(body.flatMap((s) => s.units))
      expect(units.size).toBe(1158)
      for (const rels of qrels.values())
        for (const u of rels.keys()) expect(units.has(u), u).toBe(true)
    })

    it('reaches the target nDCG@10 by meaning before the threshold (#209 AK 13)', () => {
      expect(report.semantic.n).toBe(126)
      const deviation = report.semantic.ndcg10 - SPIKE_NDCG10
      if (Math.abs(deviation) > 0.02) {
        out.push(
          `WARNUNG: nDCG@10 weicht um ${deviation.toFixed(3)} vom Spike (${SPIKE_NDCG10}) ab — Ursache suchen`
        )
      }
      expect(report.semantic.ndcg10).toBeGreaterThanOrEqual(TARGET_NDCG10)
    })

    it('repeats with the same value to two decimals in a fresh search process', async () => {
      const second = await runPipeline('Lauf 2', options())
      out.push('', ...second.log)
      const again = evaluateRun(second.run, qrels, SEARCH_SEMANTIC_THRESHOLD)
      out.push(
        `Wiederholung: nDCG@10 ${f2(again.semantic.ndcg10)} (95 %-CI ${ci(again.semantic.ci95)}), Produktiv ${f2(again.production.ndcg10)}`
      )
      expect(again.semantic.ndcg10.toFixed(2)).toBe(report.semantic.ndcg10.toFixed(2))
      expect(again.semantic.ci95[0].toFixed(2)).toBe(report.semantic.ci95[0].toFixed(2))
    }, 600_000)

    it('prints the calibration table of the threshold (#209 AK 6)', () => {
      const rows = calibrate(first.run, qrels, defaultThresholds())
      out.push(
        '',
        `Kalibrierung (aktuell SEARCH_SEMANTIC_THRESHOLD = ${SEARCH_SEMANTIC_THRESHOLD}):`,
        calibrationTable(rows)
      )
      const file = process.env.THERASCRIPT_SEARCH_QUALITY_OUT
      if (file) {
        writeFileSync(file, JSON.stringify(first.run))
        out.push(`Messdaten: ${file} (npx tsx scripts/search-calibrate.ts ${file})`)
      } else {
        out.push(
          'Messdaten für scripts/search-calibrate.ts: THERASCRIPT_SEARCH_QUALITY_OUT=<datei.json> setzen'
        )
      }
      expect(rows.length).toBeGreaterThan(0)
    })
  })
}
