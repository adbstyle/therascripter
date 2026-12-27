import { useCallback, useEffect, useState } from 'react'
import { RotateCw } from 'lucide-react'
import type { SearchModelState } from '../../../../shared/types/Search'
import {
  describeSearchModel as describe,
  searchModelStatusLabel as statusLabel
} from '../../utils/searchModelStatus'
import Toggle from '../Toggle'
import { ModelProgress, ModelRowFrame } from './ModelRow'
import { settingsButtonPrimary } from './settingsStyles'

/**
 * Zeile «Suchmodell» in Einstellungen → Modelle (Epic #192, #210 AK 4/5).
 * Reine Anzeige: das Suchmodell wird weder aktiviert noch gelöscht; fehlt es,
 * lädt es die App selbst im Hintergrund nach. Nur bei einem Fehlschlag gibt
 * es «Erneut versuchen».
 */
export default function SearchModelCard(): React.JSX.Element {
  const [state, setState] = useState<SearchModelState | null>(null)
  const [retrying, setRetrying] = useState(false)
  /** Rückmeldung, wenn «Erneut versuchen» wegen laufender Arbeit nicht sofort lädt. */
  const [deferredRetry, setDeferredRetry] = useState(false)

  useEffect(() => {
    let active = true
    window.api.search
      .open()
      .then((a) => {
        if (active) setState(a.model)
      })
      .catch(() => {
        /* Karte bleibt leer — die übrigen Einstellungen funktionieren weiter */
      })
    const unsubscribe = window.api.search.onAvailabilityChanged((a) => {
      setState(a.model)
      if (a.model.status !== 'waiting') setDeferredRetry(false)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const retry = useCallback(async () => {
    setRetrying(true)
    try {
      const next = await window.api.search.retryModel()
      setState(next.model)
      setDeferredRetry(next.model.status === 'waiting' && next.model.reason === 'busy')
    } catch {
      /* Der Zustand kommt über onAvailabilityChanged */
    } finally {
      setRetrying(false)
    }
  }, [])

  const canRetry = state?.status === 'failed' || state?.status === 'retry-scheduled'

  const ready = state?.status === 'ready'

  return (
    <ModelRowFrame
      name="Suchmodell"
      meta={
        // Angesagt wird nur der Zustandswechsel, nicht jedes Prozent
        <span role="status" aria-live="polite">
          {!state ? '' : ready ? 'Immer aktiv' : statusLabel(state)}
        </span>
      }
      description={state ? describe(state) : 'Zustand wird abgefragt…'}
      actions={
        ready && (
          <Toggle
            checked
            onChange={() => {}}
            label="Suchmodell verwenden"
            title="Wird immer gebraucht"
            locked
            dimmed
          />
        )
      }
    >
      {state?.status === 'downloading' && (
        <ModelProgress
          value={state.progress}
          label="Fortschritt beim Laden des Suchmodells"
          text={`${state.progress} %`}
        />
      )}

      {deferredRetry && (
        <p className="mt-2 text-sm text-text-secondary">
          Gerade läuft eine Aufnahme oder Verarbeitung. Das Suchmodell wird geladen, sobald sie
          abgeschlossen ist.
        </p>
      )}

      {canRetry && (
        <button
          type="button"
          onClick={retry}
          disabled={retrying}
          className={`${settingsButtonPrimary} mt-3`}
        >
          <RotateCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          Erneut versuchen
        </button>
      )}
    </ModelRowFrame>
  )
}
