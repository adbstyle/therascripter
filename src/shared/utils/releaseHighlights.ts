import {
  HIGHLIGHT_HISTORY_LENGTH,
  HIGHLIGHT_KINDS,
  MAX_HIGHLIGHTS_PER_RELEASE,
  type ReleaseHighlights
} from '../release-highlights'
import { isNewerVersion } from '../version'

export function highlightsFor(
  releases: ReleaseHighlights[],
  version: string
): ReleaseHighlights | null {
  return releases.find((release) => release.version === version) ?? null
}

/** Die installierte und die vier davor veröffentlichten Versionen, neuste zuerst. */
export function highlightHistory(
  releases: ReleaseHighlights[],
  installed: string
): ReleaseHighlights[] {
  return releases
    .filter((release) => !isNewerVersion(installed, release.version))
    .sort((a, b) => (isNewerVersion(a.version, b.version) ? 1 : -1))
    .slice(0, HIGHLIGHT_HISTORY_LENGTH)
}

/** Gründe, die eine Veröffentlichung von `version` verhindern (Issue #152); leer = in Ordnung. */
export function releaseHighlightProblems(releases: ReleaseHighlights[], version: string): string[] {
  const matching = releases.filter((release) => release.version === version)
  if (matching.length > 1) return [`Version ${version} ist mehrfach erfasst.`]
  const entries = matching[0]?.entries ?? []
  if (entries.length === 0) return [`Für Version ${version} ist kein Eintrag erfasst.`]

  const problems: string[] = []
  if (entries.length > MAX_HIGHLIGHTS_PER_RELEASE) {
    problems.push(
      `Version ${version} hat ${entries.length} Einträge, erlaubt sind höchstens ${MAX_HIGHLIGHTS_PER_RELEASE}.`
    )
  }
  entries.forEach((entry, index) => {
    const name = `Eintrag ${index + 1} von Version ${version}`
    if (!entry.title?.trim()) problems.push(`${name} hat keinen Titel.`)
    if (!entry.text?.trim()) problems.push(`${name} hat keinen Text.`)
    if (!HIGHLIGHT_KINDS.includes(entry.kind)) {
      problems.push(`${name} ist keiner Art (${HIGHLIGHT_KINDS.join(', ')}) zugeordnet.`)
    }
  })
  return problems
}
