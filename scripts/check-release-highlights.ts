/**
 * Release-Sperre (Issue #152): `npx tsx scripts/check-release-highlights.ts <version>`
 * endet mit 1, wenn für die Version keine gültigen Neuerungs-Texte erfasst sind.
 */
import { RELEASE_HIGHLIGHTS } from '../src/shared/release-highlights'
import { releaseHighlightProblems } from '../src/shared/utils/releaseHighlights'

const version = process.argv[2]
if (!version) {
  console.error('Aufruf: npx tsx scripts/check-release-highlights.ts <version>')
  process.exit(2)
}

const problems = releaseHighlightProblems(RELEASE_HIGHLIGHTS, version)
if (problems.length > 0) {
  console.error(`❌ Neuerungs-Texte fehlen oder sind ungültig (src/shared/release-highlights.ts):`)
  for (const problem of problems) console.error(`   ${problem}`)
  process.exit(1)
}
console.log(`Neuerungs-Texte für ${version} vorhanden.`)
