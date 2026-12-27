import { useEffect, useRef } from 'react'
import { AI_CLIENTS, type AiClientKey } from '../../../../shared/ai/clients'
import type { AiConnectionRequest } from '../../../../shared/types/AiConnection'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useToast } from '../../hooks/useToast'
import { isModalDialogOpen } from '../../navigation/navigation'
import { AiRequestForm, type AiRequestFormProps } from './AiRequestForm'
import { AI_REQUEST_TEXTS as T } from './aiTexts'

/**
 * Offene Anfragen. Die Patientendossiers werden erst geladen, wenn es eine
 * Anfrage gibt.
 */
export function AiRequestList({
  requests,
  onAnswering,
  onAnswered
}: {
  requests: AiConnectionRequest[]
} & Pick<AiRequestFormProps, 'onAnswering' | 'onAnswered'>): React.JSX.Element {
  const dossiers = useLiveQuery<DossierListItem[] | null>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    null
  )
  const listRef = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const known = useRef<Set<string> | null>(null)

  const focusHeading = (client?: AiClientKey): void => {
    const selector = client ? `[data-ai-request-heading="${client}"]` : '[data-ai-request-heading]'
    listRef.current?.querySelector<HTMLElement>(selector)?.focus()
  }

  // Kommt eine Anfrage, während die Seite weiter unten steht, führt der Fokus hin
  useEffect(() => {
    if (!isModalDialogOpen()) focusHeading()
  }, [])

  // Bei mehreren Anfragen steht die neue ausserhalb des Sichtfelds; der Fokus
  // bleibt, wo die Person gerade schreibt, eine Meldung nennt sie
  useEffect(() => {
    const before = known.current
    known.current = new Set(requests.map((r) => `${r.id}@${r.requestedAt}`))
    if (!before || requests.length < 2) return
    for (const r of requests) {
      if (!before.has(`${r.id}@${r.requestedAt}`)) toast.info(T.askedToo(r.client))
    }
  }, [requests, toast])

  return (
    <div ref={listRef} className="space-y-4">
      {requests.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-primary">
          <p className="font-semibold">{T.openCount(requests.length)}</p>
          {requests.map(({ id, client }) => (
            <button
              key={id}
              type="button"
              aria-label={T.goTo(client)}
              onClick={() => focusHeading(client)}
              className="rounded-lg border border-border px-3 py-1.5 font-medium text-text-secondary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {AI_CLIENTS[client].label}
            </button>
          ))}
        </div>
      )}
      {requests.map((request) => (
        <AiRequestForm
          // Eine geänderte Verbindung setzt das Formular auf den gespeicherten Stand zurück
          key={`${request.id}@${request.existing?.updatedAt ?? ''}`}
          request={request}
          dossiers={dossiers.data}
          dossiersFailed={dossiers.error !== null}
          onReloadDossiers={() => void dossiers.refresh()}
          onAnswering={onAnswering}
          onAnswered={onAnswered}
        />
      ))}
    </div>
  )
}
