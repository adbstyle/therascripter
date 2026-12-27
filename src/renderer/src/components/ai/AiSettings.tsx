import { useCallback, useEffect, useRef } from 'react'
import type { AiClientKey } from '../../../../shared/ai/clients'
import type { AiConnection } from '../../../../shared/types/AiConnection'
import { normalizeDossierKey } from '../../../../shared/utils/dossier-normalize'
import { useAiOverview } from '../../hooks/useAiOverview'
import { useToast } from '../../hooks/useToast'
import { AiConnectionList } from './AiConnectionList'
import { AiDataOverview } from './AiDataOverview'
import { AiRequestList } from './AiRequestList'
import { AiSetupSection } from './AiSetupSection'
import { AI_PAGE_TEXTS as T, AI_REQUEST_TEXTS } from './aiTexts'

/**
 * Einstellungen → KI-Verbindungen (#260): offene Anfragen zuoberst, darunter
 * die bestehenden Verbindungen und die Einrichtung.
 */
export default function AiSettings(): React.JSX.Element {
  const toast = useToast()
  const { data: overview, error, refresh, setData } = useAiOverview()
  const rootRef = useRef<HTMLDivElement>(null)
  /** Anfragen der zuletzt gezeigten Übersicht. */
  const shown = useRef(new Map<string, AiClientKey>())
  /** Anfragen, deren Verschwinden der USER selbst ausgelöst hat. */
  const answered = useRef(new Set<string>())

  // Einstellungsdateien der KI-Anwendungen ändern sich auch ausserhalb von Therascript
  useEffect(() => {
    const onFocus = (): void => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])

  useEffect(() => {
    if (!overview) return
    const now = new Map(overview.requests.map((r) => [r.id, r.client]))
    const left = [...shown.current].filter(([id]) => !now.has(id))
    shown.current = now
    if (left.length === 0) return
    for (const [id, client] of left) {
      if (!answered.current.has(id)) toast.info(AI_REQUEST_TEXTS.gone(client))
    }
    // Der Knopf mit dem Fokus ist mit der Anfrage verschwunden
    if (document.activeElement === null || document.activeElement === document.body) {
      const next =
        rootRef.current?.querySelector<HTMLElement>('[data-ai-request-heading]') ??
        rootRef.current?.querySelector<HTMLElement>('[data-ai-connections-heading]')
      next?.focus()
    }
  }, [overview, toast])

  const onAnswering = useCallback((requestId: string, answering: boolean) => {
    if (answering) answered.current.add(requestId)
    else answered.current.delete(requestId)
  }, [])

  const onRemoving = useCallback((client: AiClientKey, removing: boolean) => {
    for (const [id, of] of shown.current) {
      if (of !== client) continue
      if (removing) answered.current.add(id)
      else answered.current.delete(id)
    }
  }, [])

  const reload = useCallback(() => void refresh(), [refresh])

  // Sofort übernehmen: das Anfrageformular setzt sich damit ohne Umweg zurück.
  // Gleich sortiert wie im Main-Prozess, sonst verschöbe das Nachladen die Karte
  // mit dem Fokus.
  const onUpdated = useCallback(
    (connection: AiConnection) => {
      setData((current) => {
        if (!current) return current
        const key = (c: AiConnection): string => normalizeDossierKey(c.name)
        return {
          ...current,
          connections: current.connections
            .map((c) => (c.id === connection.id ? connection : c))
            .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)),
          requests: current.requests.map((r) =>
            r.existing?.id === connection.id
              ? { ...r, existing: connection, suggestedName: connection.name }
              : r
          )
        }
      })
    },
    [setData]
  )

  if (!overview) {
    if (!error) return <div className="text-sm text-text-tertiary">{T.loading}</div>
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-error-text">
          {T.loadFailed}
        </p>
        <button
          type="button"
          onClick={reload}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2"
        >
          {T.retry}
        </button>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="max-w-2xl space-y-8 pb-8">
      <p className="text-sm text-text-secondary">{T.intro}</p>
      {overview.requests.length > 0 && (
        <AiRequestList requests={overview.requests} onAnswering={onAnswering} onAnswered={reload} />
      )}
      <AiConnectionList
        overview={overview}
        onUpdated={onUpdated}
        onRemoving={onRemoving}
        onChanged={reload}
      />
      <AiSetupSection overview={overview} onRemoving={onRemoving} onChanged={reload} />
      <AiDataOverview />
    </div>
  )
}
