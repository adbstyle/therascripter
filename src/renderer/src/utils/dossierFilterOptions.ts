import { overviewCollator } from './wordMatch'
import { dossierLabel } from './dossierFormat'
import { NO_DOSSIER } from '../stores/overviews'
import type { DossierRef } from '../../../shared/types/Dossier'

/** Werte des Filters «Patientendossier»: alle nach Namen, davor «Ohne Dossier». */
export function dossierFilterOptions(
  dossiers: readonly DossierRef[],
  ambiguous: ReadonlySet<string>
): { value: string; label: string; separate?: boolean }[] {
  return [
    ...dossiers
      .map((d) => ({ value: d.id, label: dossierLabel(d, ambiguous) }))
      .sort((a, b) => overviewCollator.compare(a.label, b.label)),
    { value: NO_DOSSIER, label: 'Ohne Dossier', separate: true }
  ]
}
