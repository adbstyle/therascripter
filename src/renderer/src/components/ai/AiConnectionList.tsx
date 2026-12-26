import { useId } from 'react'
import { AI_CLIENTS } from '../../../../shared/ai/clients'
import type { AiConnection } from '../../../../shared/types/AiConnection'
import { AI_CONNECTION_TEXTS as T } from './aiTexts'

/** Bestehende Verbindungen, nur zur Anzeige. */
export function AiConnectionList({
  connections
}: {
  connections: AiConnection[]
}): React.JSX.Element {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2
        id={headingId}
        tabIndex={-1}
        data-ai-connections-heading=""
        className="-mx-1 rounded-md px-1 text-sm font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {T.heading}
      </h2>
      {connections.length === 0 ? (
        <p className="text-sm text-text-secondary">{T.empty}</p>
      ) : (
        <ul className="space-y-2">
          {connections.map((connection) => (
            <li
              key={connection.id}
              className="rounded-xl border border-border bg-surface-0 px-5 py-3"
            >
              <p className="break-words text-sm font-semibold text-text-primary">
                {connection.name}
              </p>
              <p className="text-sm text-text-secondary">{AI_CLIENTS[connection.client].label}</p>
              <p className="text-xs text-text-tertiary">
                {T.counts(
                  connection.rights.length,
                  connection.rights.filter((r) => r.right === 'write').length
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
