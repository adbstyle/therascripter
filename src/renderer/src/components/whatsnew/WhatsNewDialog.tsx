import { useCallback, useEffect, useRef, useState } from 'react'
import { DialogShell } from '../DialogShell'
import { HighlightList } from './HighlightList'
import { RELEASE_HIGHLIGHTS } from '../../../../shared/release-highlights'
import { highlightsFor } from '../../../../shared/utils/releaseHighlights'
import { useNavigation } from '../../navigation/navigation'
import { useRecordingState } from '../../contexts/recording'

/**
 * Neuerungen der installierten Version, einmal nach jedem Versionswechsel
 * (#151). Liegt nur in der AppShell, erscheint also erst nach der Ersteinrichtung.
 */
export function WhatsNewDialog(): React.JSX.Element | null {
  const [version, setVersion] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const { navigate } = useNavigation()
  const { isRecording, stopRecording } = useRecordingState()

  useEffect(() => {
    let cancelled = false
    window.api.whatsNew
      .state()
      .then((state) => {
        if (!cancelled && state.autoShow) setVersion(state.version)
      })
      .catch(() => {
        // Ohne Stand keine Anzeige; der Verlauf bleibt in den Einstellungen
      })
    return () => {
      cancelled = true
    }
  }, [])

  const release = version ? highlightsFor(RELEASE_HIGHLIGHTS, version) : null

  const close = useCallback(() => {
    setVersion(null)
    void window.api.whatsNew.dismiss()
  }, [])

  const visible = release !== null
  useEffect(() => {
    if (visible) closeRef.current?.focus()
  }, [visible])

  if (!release) return null

  const title = `Neu in Version ${release.version}`
  return (
    <DialogShell ariaLabel={title} onDismiss={close}>
      <h2 className="mb-4 text-lg font-semibold text-text-primary">{title}</h2>
      <div className="max-h-[60vh] overflow-y-auto">
        <HighlightList entries={release.entries} />
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
        {isRecording && (
          <button
            type="button"
            className="mr-auto rounded-lg border border-error-border px-3 py-2 text-sm font-medium text-recording hover:bg-error-bg"
            onClick={() => void stopRecording()}
          >
            Aufnahme stoppen
          </button>
        )}
        <button
          type="button"
          className="rounded-lg px-3 py-2 text-sm font-medium text-text-secondary hover:bg-surface-2"
          onClick={() => {
            close()
            navigate({ kind: 'settings', subpage: 'neuerungen' })
          }}
        >
          Frühere Versionen
        </button>
        <button
          ref={closeRef}
          type="button"
          className="rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-white hover:bg-primary-solid-hover"
          onClick={close}
        >
          Schliessen
        </button>
      </div>
    </DialogShell>
  )
}
