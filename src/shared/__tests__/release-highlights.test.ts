import { describe, expect, it } from 'vitest'
import { RELEASE_HIGHLIGHTS, type ReleaseHighlights } from '../release-highlights'
import { highlightHistory, releaseHighlightProblems } from '../utils/releaseHighlights'

const entry = { kind: 'feature' as const, title: 'Titel', text: 'Text' }
const release = (version: string, entries = [entry]): ReleaseHighlights => ({ version, entries })

describe('release highlights', () => {
  it('has valid texts for every recorded version (#152)', () => {
    for (const { version } of RELEASE_HIGHLIGHTS) {
      expect(releaseHighlightProblems(RELEASE_HIGHLIGHTS, version)).toEqual([])
    }
  })

  it('names earlier rights and the missing pseudonymisation for linked literature (#284)', () => {
    const entries = RELEASE_HIGHLIGHTS.find(({ version }) => version === '0.16.0')?.entries ?? []
    const ai = entries.find(({ title }) => title.includes('KI-Anwendungen'))
    expect(ai?.text).toContain('Leserechte, die Sie früher erteilt haben')
    expect(ai?.text).toContain('ohne Pseudonymisierung')
  })

  it('blocks a version without entries, with too many, or without kind/title/text', () => {
    expect(releaseHighlightProblems([], '1.0.0')).toHaveLength(1)
    expect(releaseHighlightProblems([release('1.0.0', [])], '1.0.0')).toHaveLength(1)
    expect(
      releaseHighlightProblems([release('1.0.0', [entry, entry, entry, entry])], '1.0.0')
    ).toHaveLength(1)
    const broken = [release('1.0.0', [{ kind: 'other' as never, title: ' ', text: '' }])]
    expect(releaseHighlightProblems(broken, '1.0.0')).toHaveLength(3)
  })

  it('shows the installed and four earlier versions, newest first, never newer ones', () => {
    const all = ['1.0.0', '1.2.0', '1.10.0', '1.1.0', '1.3.0', '1.4.0', '1.5.0'].map((v) =>
      release(v)
    )
    expect(highlightHistory(all, '1.5.0').map((r) => r.version)).toEqual([
      '1.5.0',
      '1.4.0',
      '1.3.0',
      '1.2.0',
      '1.1.0'
    ])
  })
})
