import { useEffect, useRef } from 'react'
import type { AiConnectionRequest } from '../../../../shared/types/AiConnection'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { isModalDialogOpen } from '../../navigation/navigation'
import { AiRequestForm, type AiRequestFormProps } from './AiRequestForm'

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

  // Kommt eine Anfrage, während die Seite weiter unten steht, führt der Fokus hin
  useEffect(() => {
    if (isModalDialogOpen()) return
    listRef.current?.querySelector<HTMLElement>('[data-ai-request-heading]')?.focus()
  }, [])

  return (
    <div ref={listRef} className="space-y-4">
      {requests.map((request) => (
        <AiRequestForm
          key={request.id}
          request={request}
          dossiers={dossiers.data}
          dossiersFailed={dossiers.error !== null}
          onAnswering={onAnswering}
          onAnswered={onAnswered}
        />
      ))}
    </div>
  )
}
