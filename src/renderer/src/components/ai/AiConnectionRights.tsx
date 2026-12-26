import type { AiClientKey } from '../../../../shared/ai/clients'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { AiNotices } from './AiNotice'
import { AiRightsField } from './AiRightsField'
import type { AiRightsMap } from './aiRights'
import { AI_CONNECTION_TEXTS as T } from './aiTexts'

/**
 * Aufgeklappter Bereich einer Verbindung (#240 AK 3, 4, 6). Die Hinweise stehen
 * vor der Tabelle, weil schon der erste Klick wirkt. Die Patientendossiers
 * werden erst hier geladen.
 */
export function AiConnectionRights({
  client,
  name,
  rights,
  onChange
}: {
  client: AiClientKey
  name: string
  rights: AiRightsMap
  onChange: (change: (rights: AiRightsMap) => AiRightsMap) => void
}): React.JSX.Element {
  const dossiers = useLiveQuery<DossierListItem[] | null>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    null
  )

  return (
    <div role="group" aria-label={T.rightsOf(name)} className="space-y-3">
      <AiNotices client={client} heading={T.beforeHeading} data={T.data(client)} />
      <p className="text-sm text-text-secondary">{T.immediate}</p>
      <AiRightsField
        dossiers={dossiers.data}
        failed={dossiers.error !== null}
        onReload={() => void dossiers.refresh()}
        rights={rights}
        onChange={onChange}
        texts={{ loadFailed: T.loadFailed, empty: T.noDossiers }}
        tableLabel={T.rightsOf(name)}
      />
    </div>
  )
}
