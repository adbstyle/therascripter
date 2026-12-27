import { join } from 'path'
import { buildUnits } from '../src/main/search/chunker'
import { readFixtureDocs } from '../src/main/search/__tests__/chunker-fixture-docs'

/**
 * Textstellen (Units) des Literatur-Referenz-Sets als JSONL {unit, text} —
 * genau die, auf die sich die Relevanzurteile in `qrels.jsonl` beziehen.
 *
 * Aufruf: npx tsx scripts/literature-units.ts [Artikel-ID]
 */
const ROOT = join(__dirname, '..', 'tests', 'fixtures', 'search-literature')

for (const doc of readFixtureDocs(ROOT)) {
  if (process.argv[2] && doc.id !== process.argv[2]) continue
  const pieces = new Map<number, number>()
  for (const unit of buildUnits(doc.document, doc.type)) {
    const piece = pieces.get(unit.p) ?? 0
    pieces.set(unit.p, piece + 1)
    const id = `${doc.id}:${String(unit.p).padStart(3, '0')}.${piece}`
    console.log(JSON.stringify({ unit: id, text: unit.text }))
  }
}
