import type { ReconcileEvent, ReconcileReason } from '../../../../shared/types/ReconcileEvent'
import type { ModelGroup } from '../../../../shared/validation/model-catalog-schemas'
import { Notice } from './SettingsUi'
import { settingsButton } from './settingsStyles'

interface Props {
  events: ReconcileEvent[]
  onDismiss: () => void
}

const GROUP_LABEL: Record<ModelGroup, string> = {
  asr: 'Spracherkennung',
  diarization: 'Sprechererkennung',
  ner: 'Pseudonymisierung',
  summarization: 'Zusammenfassung',
  // Kein Slot, also heute kein Reconcile-Event — der Eintrag hält die Map vollständig
  search: 'Suche'
}

const REASON_LABEL: Record<ReconcileReason, string> = {
  'model-removed': 'Vorheriges Modell nicht mehr gefunden — kein Ersatz installiert',
  'default-promoted': 'Vorheriges Modell nicht mehr gefunden — Standard wurde aktiviert',
  'group-cleared': 'Vorheriges Modell nicht mehr gefunden — Schritt wird übersprungen',
  'model-retired':
    'Vorheriges Modell wird nicht mehr unterstützt und wurde entfernt — Nachfolger unten herunterladen',
  'default-changed':
    'Neues Standardmodell aktiviert — das bisherige bleibt installiert, Sie können unten zurückwechseln'
}

// Ein ausgemustertes Modell einer Pflichtgruppe wird gleich durch ein
// installiertes ersetzt — dann gibt es nichts mehr herunterzuladen.
const RETIRED_REPLACED_LABEL =
  'Vorheriges Modell wird nicht mehr unterstützt und wurde entfernt — ein installiertes Modell wurde aktiviert'

function reasonLabel(e: ReconcileEvent): string {
  if (e.reason === 'model-retired' && e.toModelId !== null) return RETIRED_REPLACED_LABEL
  return REASON_LABEL[e.reason]
}

/**
 * Issue #84 / Story C — surfaces invariant repairs the bootstrap reconciler
 * made (active model deleted from disk → promoted to default / cleared) and
 * models retired from the catalog (`retireObsoleteModels`). The
 * sidebar dot routed the user here; this banner explains *what* was changed
 * and lets them dismiss the notice. Persisted reconcile events are deleted
 * server-side when the user clicks "Verstanden".
 */
export default function ReconcileEventsBanner({ events, onDismiss }: Props): React.JSX.Element {
  return (
    <Notice tone="info" role="status" className="shrink-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="font-semibold">Automatische Anpassung</h3>
          {events.map((e) => (
            <div key={e.id}>
              <p>
                {GROUP_LABEL[e.group]}: Bisher aktiv:{' '}
                {e.fromLabel ?? e.fromModelId ?? '— (kein Modell)'}. Jetzt aktiv:{' '}
                {e.toLabel ?? e.toModelId ?? '— (kein Modell)'}.
              </p>
              <p>Grund: {reasonLabel(e)}.</p>
            </div>
          ))}
          <p>Sie können die Auswahl unten jederzeit anpassen.</p>
        </div>
        <button type="button" onClick={onDismiss} className={settingsButton}>
          Verstanden
        </button>
      </div>
    </Notice>
  )
}
