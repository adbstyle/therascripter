import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { dossierLabel } from '../../utils/dossierFormat'
import type { DossierRef } from '../../../../shared/types/Dossier'

interface SpeakerScopeSwitchProps {
  dossiers: DossierRef[]
  /** Dossier, aus dessen Sicht die Sprecher benannt sind. */
  dossierId: string
  onChange: (dossierId: string) => void
}

/** Kopf einer Sitzung mit mehreren Dossiers: aus wessen Sicht die Sprecher heissen (#257). */
export function SpeakerScopeSwitch({
  dossiers,
  dossierId,
  onChange
}: SpeakerScopeSwitchProps): React.JSX.Element {
  const ambiguous = useAmbiguousDossierNames()
  return (
    <label className="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
      <span className="shrink-0">Sprechernamen aus:</span>
      <select
        value={dossierId}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 max-w-[16rem] truncate rounded-md border border-border-strong bg-surface-0 px-1.5 py-0.5 text-xs text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {dossiers.map((dossier) => (
          <option key={dossier.id} value={dossier.id}>
            {dossierLabel(dossier, ambiguous)}
          </option>
        ))}
      </select>
    </label>
  )
}
