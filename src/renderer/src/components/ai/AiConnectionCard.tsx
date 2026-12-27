import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AI_CLIENTS } from '../../../../shared/ai/clients'
import type { AiConnection } from '../../../../shared/types/AiConnection'
import { useToast } from '../../hooks/useToast'
import { settingsButton } from '../settings/settingsStyles'
import { AiAccessLog } from './AiAccessLog'
import { AiConnectionMenu } from './AiConnectionMenu'
import { AiConnectionRights } from './AiConnectionRights'
import { toRightsList, toRightsMap, type AiRightsMap } from './aiRights'
import { AI_ACCESS_TEXTS, AI_CONNECTION_TEXTS as T } from './aiTexts'

const PANEL = 'mt-2.5 rounded-[10px] border border-border bg-surface-1 px-3.5 py-3'

interface AiConnectionCardProps {
  connection: AiConnection
  /** Dieselbe KI-Anwendung hat gerade eine Anfrage offen. */
  requestOpen: boolean
  onUpdated: (connection: AiConnection) => void
  onChanged: () => void
  onRename: (connection: AiConnection) => void
  onDelete: (connection: AiConnection) => void
}

export function AiConnectionCard({
  connection,
  requestOpen,
  onUpdated,
  onChanged,
  onRename,
  onDelete
}: AiConnectionCardProps): React.JSX.Element {
  const toast = useToast()
  const rightsId = useId()
  const [expanded, setExpanded] = useState(false)
  const logId = useId()
  const [logOpen, setLogOpen] = useState(false)
  const { id, client, name } = connection

  // Die Rechte liegen in der Karte: Zuklappen verliert nichts
  const saved = useMemo(() => toRightsMap(connection.rights), [connection.rights])
  const [draft, setDraft] = useState<AiRightsMap | null>(null)
  /** Letzter Klickstand, solange er noch gespeichert wird. */
  const pending = useRef<AiRightsMap | null>(null)
  const seq = useRef(0)
  const shown = draft ?? saved
  // Über eine Ref, damit `change` stabil bleibt (die Zeilen sind memoisiert)
  const savedRef = useRef(saved)
  useLayoutEffect(() => {
    savedRef.current = saved
  }, [saved])

  const change = useCallback(
    (apply: (rights: AiRightsMap) => AiRightsMap) => {
      // Rasche Klicks bauen aufeinander auf
      const next = apply(pending.current ?? savedRef.current)
      pending.current = next
      setDraft(next)
      const run = ++seq.current
      void (async () => {
        try {
          const result = await window.api.ai.setRights(id, toRightsList(next))
          // Auch eine überholte Antwort ist gespeichert: scheitert der spätere Klick, gilt sie.
          // Sofort: ein Klick vor dem nächsten Rendern baut auf dem Gespeicherten auf
          if (result.ok) savedRef.current = toRightsMap(result.connection.rights)
          if (run !== seq.current) return // ein späterer Klick trägt den ganzen Stand
          if (result.ok) onUpdated(result.connection)
          else {
            toast.info(T.gone)
            onChanged()
          }
        } catch (error) {
          console.error('[KI-Verbindungen] Rechte nicht gespeichert:', error)
          if (run !== seq.current) return
          toast.error(T.rightsFailed)
          onChanged()
        }
        pending.current = null
        setDraft(null)
      })()
    },
    [id, onUpdated, onChanged, toast]
  )

  return (
    <li className="border-b border-border py-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[160px] flex-1">
          <p className="break-words text-sm font-semibold text-text-primary">{name}</p>
          <p className="text-sm text-text-secondary">{AI_CLIENTS[client].label}</p>
          <p className="text-xs text-text-secondary">
            {T.counts(shown.size, [...shown.values()].filter((right) => right === 'write').length)}
          </p>
          {requestOpen && (
            <p className="mt-1 text-xs text-text-secondary">{T.requestOpen(client)}</p>
          )}
        </div>
        <button
          type="button"
          className={settingsButton}
          aria-label={T.actionLabel(T.editRights, name)}
          aria-expanded={expanded}
          aria-controls={rightsId}
          onClick={() => setExpanded((open) => !open)}
        >
          {T.editRights}
        </button>
        <button
          type="button"
          className={settingsButton}
          aria-label={T.actionLabel(AI_ACCESS_TEXTS.button, name)}
          aria-expanded={logOpen}
          aria-controls={logId}
          onClick={() => setLogOpen((open) => !open)}
        >
          {AI_ACCESS_TEXTS.button}
        </button>
        <AiConnectionMenu
          name={name}
          onRename={() => onRename(connection)}
          onDelete={() => onDelete(connection)}
        />
      </div>
      <div id={rightsId} hidden={!expanded}>
        {expanded && (
          <div className={PANEL}>
            <AiConnectionRights client={client} name={name} rights={shown} onChange={change} />
          </div>
        )}
      </div>
      <div id={logId} hidden={!logOpen}>
        {logOpen && (
          <div className={PANEL}>
            <AiAccessLog connectionId={id} name={name} />
          </div>
        )}
      </div>
    </li>
  )
}
