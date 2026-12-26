import { useCallback, useEffect, useRef, useState } from 'react'
import { DialogShell } from '../DialogShell'
import { HighlightList } from './HighlightList'
import { RELEASE_HIGHLIGHTS } from '../../../../shared/release-highlights'
import { highlightsFor } from '../../../../shared/utils/releaseHighlights'
import { isModalDialogOpen, useNavigation } from '../../navigation/navigation'

/**
 * Neuerungen der installierten Version, einmal nach jedem Versionswechsel
 * (#151). Liegt nur in der AppShell, erscheint also erst nach der Ersteinrichtung.
 * `ready`: die übrigen Start-Hinweise sind behandelt. Ein offener Dialog wird
 * abgewartet. Einmal offen, bleibt der Dialog offen, auch wenn später ein Hinweis
 * dazukommt.
 */
export function WhatsNewDialog({ ready }: { ready: boolean }): React.JSX.Element | null {
  const [version, setVersion] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const { navigate } = useNavigation()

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

  const [opened, setOpened] = useState(false)
  useEffect(() => {
    // Erst prüfen, wenn auch die Antwort da ist: sie kommt nach den nativen Start-Fragen
    if (!ready || !version || opened) return
    if (!isModalDialogOpen()) {
      setOpened(true)
      return
    }
    // Nie über einen offenen Dialog: ein Esc schlösse beide
    const observer = new MutationObserver(() => {
      if (!isModalDialogOpen()) setOpened(true)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [ready, version, opened])

  const release = opened && version ? highlightsFor(RELEASE_HIGHLIGHTS, version) : null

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
      <div className="mt-6 flex items-center justify-end gap-3">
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
