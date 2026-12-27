import { useCallback, useMemo } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useToast } from '../../hooks/useToast'
import { filterDossiers, prepareDossierFilter } from '../../utils/dossierFilter'
import {
  ambiguousDossierNames,
  dossierIdentification,
  dossierLabel,
  dossierListName
} from '../../utils/dossierFormat'
import { CheckboxPopover, MAX_RENDERED_ITEMS } from '../common/CheckboxPopover'
import type { CheckboxPopoverItem } from '../common/CheckboxPopover'
import type { DossierListItem, DossierRef } from '../../../../shared/types/Dossier'

/** Mehr Zeilen rendert die Auswahl nicht — die Suche grenzt ein (#205). */
export const MAX_RENDERED_DOSSIERS = MAX_RENDERED_ITEMS

interface AssignDossiersPopoverProps {
  /** `note`: `sessionId`/`sessionLabel` gehören zu einer Notiz (#265 AK 4). */
  kind?: 'session' | 'note'
  sessionId: string
  /** Titel in der gewählten Ansicht — für Überschrift und Fehlermeldungen. */
  sessionLabel: string
  /** Aktuell zugeordnete Dossiers (laden über `sessions:changed` nach). */
  assigned: DossierRef[]
  /** Schliessen (Esc, «Fertig», Klick daneben); der Aufrufer gibt den Fokus zurück. */
  onClose: () => void
}

/**
 * Auswahl zum Zuordnen und Lösen (#205 AK 1–3, 24), als Popover an der
 * Plakette (`CheckboxPopover`). Scheitert ein Häkchen, nennt eine Meldung
 * Inhalt und Dossier. Gleichnamige Dossiers unterscheidet die Zeile über
 * Geburtsdatum und Dossier-ID — auch im zugänglichen Namen der Checkbox.
 */
export function AssignDossiersPopover({
  kind = 'session',
  sessionId,
  sessionLabel,
  assigned,
  onClose
}: AssignDossiersPopoverProps): React.JSX.Element {
  const toast = useToast()

  const dossiers = useLiveQuery<DossierListItem[]>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    []
  )

  const assignedIds = useMemo(() => new Set(assigned.map((d) => d.id)), [assigned])

  const items = useMemo(
    () =>
      dossiers.data.map((dossier): CheckboxPopoverItem => {
        const identification = dossierIdentification(dossier)
        return {
          id: dossier.id,
          name: dossierListName(dossier),
          detail: identification || undefined,
          // Eindeutiger Name: «Meier, Anna (11.06.1969 · K7QF-2M9X)»
          accessibleName: identification
            ? `${dossierListName(dossier)} (${identification})`
            : dossierListName(dossier)
        }
      }),
    [dossiers.data]
  )
  const groups = useMemo(
    () => [
      {
        id: 'dossiers',
        items,
        empty: 'Noch keine Patientendossiers. Legen Sie eines unter «Alle Patientendossiers» an.'
      }
    ],
    [items]
  )

  const prepared = useMemo(() => prepareDossierFilter(dossiers.data), [dossiers.data])
  const filter = useCallback(
    (all: CheckboxPopoverItem[], query: string) => {
      const matches = new Set(filterDossiers(prepared, query).map((d) => d.id))
      return all.filter((item) => matches.has(item.id))
    },
    [prepared]
  )

  // Die Liste kennt alle Dossiers: gleichnamige mit Zusatz nennen
  function nameOf(id: string): string {
    const dossier = dossiers.data.find((d) => d.id === id)
    return dossier ? dossierLabel(dossier, ambiguousDossierNames(dossiers.data)) : ''
  }

  async function toggle(id: string, next: boolean): Promise<boolean> {
    const name = nameOf(id)
    let ok = false
    try {
      const api = kind === 'note' ? window.api.notes : window.api.dossiers
      const result = next ? await api.assign(sessionId, id) : await api.unassign(sessionId, id)
      ok = result.ok
    } catch {
      ok = false
    }
    if (!ok) {
      toast.error(
        next
          ? `«${sessionLabel}» konnte dem Patientendossier «${name}» nicht zugeordnet werden.`
          : `Die Zuordnung von «${sessionLabel}» zum Patientendossier «${name}» konnte nicht gelöst werden.`
      )
    }
    return ok
  }

  function announce(item: CheckboxPopoverItem, next: boolean, ok: boolean): string {
    const name = nameOf(item.id)
    if (ok) return next ? `«${name}» zugeordnet.` : `Zuordnung zu «${name}» gelöst.`
    return next
      ? `«${name}» konnte nicht zugeordnet werden.`
      : `Zuordnung zu «${name}» konnte nicht gelöst werden.`
  }

  return (
    <CheckboxPopover
      heading={`Patientendossiers für «${sessionLabel}» zuordnen`}
      searchLabel="Patientendossier suchen"
      groups={groups}
      checkedIds={assignedIds}
      loading={dossiers.loading && dossiers.data.length === 0}
      onToggle={toggle}
      announce={announce}
      filter={filter}
      noMatch={(query) => `Kein Patientendossier passt zu «${query}».`}
      onClose={onClose}
    />
  )
}
