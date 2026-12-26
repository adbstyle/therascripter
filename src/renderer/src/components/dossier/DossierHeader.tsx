import type { ReactNode } from 'react'
import type { DossierRef } from '../../../../shared/types/Dossier'
import { formatSwissDate } from '../../../../shared/utils/calendar-date'
import { dossierDisplayName, entryCountLabel } from '../../utils/dossierFormat'

interface DossierHeaderProps {
  dossier: DossierRef
  /** Anzahl zugeordneter Einträge; null, solange sie nicht geladen ist. */
  entryCount: number | null
  /** Aktionen rechts (`DossierHeaderActions`). */
  actions: ReactNode
}

/**
 * Kopf der Dossier-Seite: «Lukas Hofer», darunter
 * «Dossier-ID K7QF-2M9X · geboren 03.02.1978 · 9 Einträge». Zeigt den
 * gespeicherten Stand; ein noch nicht gespeicherter Entwurf steht nur im
 * Formular. Die Dossier-ID lässt sich mit einem Klick markieren (#260 AK 7).
 */
export function DossierHeader({
  dossier,
  entryCount,
  actions
}: DossierHeaderProps): React.JSX.Element {
  const details = [
    dossier.birthDate ? `geboren ${formatSwissDate(dossier.birthDate)}` : null,
    entryCount === null ? null : entryCountLabel(entryCount)
  ]
    .filter(Boolean)
    .join(' · ')

  // Name links, Aktionen rechts, solange beides ungebrochen nebeneinander
  // passt; sonst die Aktionen in EINER Zeile unter dem Namen. Kein fester
  // Umbruchpunkt: die nötige Breite hängt von Knöpfen und Schrift ab.
  // Container-Query: die Knöpfe kürzen sich in schmalem Kopf auf das Symbol
  return (
    <div className="@container">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="break-words text-[22px] font-semibold leading-7 text-text-primary">
            {dossierDisplayName(dossier)}
          </h1>
          <span className="text-xs text-text-secondary">
            {dossier.publicId && (
              <>
                Dossier-ID <span className="select-all">{dossier.publicId}</span>
                {details && ' · '}
              </>
            )}
            {details}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 @min-[38rem]:flex-nowrap">{actions}</div>
      </header>
    </div>
  )
}
