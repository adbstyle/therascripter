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
    <div className="mt-3">
      {releases.map((release) => (
        <section
          key={release.version}
          aria-labelledby={`release-${release.version}`}
          className="flex gap-6 border-t border-border py-5 first:border-t-0 first:pt-0"
        >
          <h3
            id={`release-${release.version}`}
            className="w-14 shrink-0 text-sm font-semibold text-text-primary"
          >
            <span className="sr-only">Version </span>
            {release.version}
          </h3>
          <div className="min-w-0 flex-1">
            <HighlightList entries={release.entries} />
          </div>
        </section>
      ))}
    </div>
  )
}
