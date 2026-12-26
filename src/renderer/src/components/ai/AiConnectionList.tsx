import { useId, useRef, useState } from 'react'
import type { AiClientKey } from '../../../../shared/ai/clients'
import type { AiConnection, AiOverview } from '../../../../shared/types/AiConnection'
import { useToast } from '../../hooks/useToast'
import { ConfirmDialog } from '../ConfirmDialog'
import { AiConnectionCard } from './AiConnectionCard'
import { AI_CONNECTION_TEXTS as T } from './aiTexts'
import { RenameConnectionDialog } from './RenameConnectionDialog'

interface AiConnectionListProps {
  overview: AiOverview
  /** Die gespeicherte Verbindung nach Umbenennen oder Rechteänderung. */
  onUpdated: (connection: AiConnection) => void
  /** Vor bzw. nach einem Löschen, das die offene Anfrage mitnimmt. */
  onRemoving: (client: AiClientKey, removing: boolean) => void
  onChanged: () => void
}

/** Bestehende Verbindungen: Rechte ändern, umbenennen, löschen (#240). */
export function AiConnectionList({
  overview,
  onUpdated,
  onRemoving,
  onChanged
}: AiConnectionListProps): React.JSX.Element {
  const toast = useToast()
  const headingId = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [renaming, setRenaming] = useState<AiConnection | null>(null)
  const [deleting, setDeleting] = useState<AiConnection | null>(null)
  const busyRef = useRef(false)
  const { connections } = overview

  const hasRequest = (client: AiClientKey): boolean =>
    overview.requests.some((r) => r.client === client)

  function deleteText({ client }: AiConnection): string {
    const state = overview.apps.find((a) => a.client === client)?.state
    return T.deleteText(client, {
      staysSetUp: state === 'set-up' || state === 'other-copy',
      requestOpen: hasRequest(client),
      desktopRightsApply:
        client === 'claude-code' && connections.some((c) => c.client === 'claude-desktop')
    })
  }

  async function confirmDelete(connection: AiConnection): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setDeleting(null)
    onRemoving(connection.client, true) // keine Meldung «nicht mehr offen»
    try {
      await window.api.ai.deleteConnection(connection.id)
      headingRef.current?.focus()
      toast.success(T.deleted(connection.name))
    } catch (error) {
      console.error('[KI-Verbindungen] Löschen fehlgeschlagen:', error)
      onRemoving(connection.client, false)
      toast.error(T.deleteFailed)
    } finally {
      busyRef.current = false
      onChanged()
    }
  }

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <h2
        ref={headingRef}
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
            <AiConnectionCard
              key={connection.id}
              connection={connection}
              requestOpen={hasRequest(connection.client)}
              onUpdated={onUpdated}
              onChanged={onChanged}
              onRename={setRenaming}
              onDelete={setDeleting}
            />
          ))}
        </ul>
      )}

      {renaming && (
        <RenameConnectionDialog
          connection={renaming}
          onClose={() => setRenaming(null)}
          onUpdated={onUpdated}
          onChanged={onChanged}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={T.deleteTitle(deleting.name)}
          message={deleteText(deleting)}
          confirmLabel={T.deleteConfirm}
          destructive
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete(deleting)}
        />
      )}
    </section>
  )
}
