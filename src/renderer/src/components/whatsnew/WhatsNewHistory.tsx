import { useEffect, useState } from 'react'
import { HighlightList } from './HighlightList'
import { RELEASE_HIGHLIGHTS } from '../../../../shared/release-highlights'
import { highlightHistory } from '../../../../shared/utils/releaseHighlights'

/** Einstellungen → Neuerungen: Verlauf der letzten Versionen (#151). */
export default function WhatsNewHistory(): React.JSX.Element {
  const [version, setVersion] = useState<string | null>(null)

  useEffect(() => {
    window.api.system.aboutInfo().then((info) => setVersion(info.version))
  }, [])

  const releases = version ? highlightHistory(RELEASE_HIGHLIGHTS, version) : []

  return (
    <div className="max-w-lg space-y-8">
      {releases.map((release) => (
        <section key={release.version} aria-labelledby={`release-${release.version}`}>
          <h3
            id={`release-${release.version}`}
            className="mb-3 text-base font-semibold text-text-primary"
          >
            Version {release.version}
          </h3>
          <HighlightList entries={release.entries} />
        </section>
      ))}
    </div>
  )
}
