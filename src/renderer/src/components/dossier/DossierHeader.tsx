import type { DossierRef } from '../../../../shared/types/Dossier'
import { formatSwissDate } from '../../../../shared/utils/calendar-date'
import { dossierDisplayName, entryCountLabel } from '../../utils/dossierFormat'

/** Name in der Seitenzeile; gekürzt bleibt er als Tooltip lesbar. */
export function DossierTitle({ dossier }: { dossier: DossierRef }): React.JSX.Element {
  const name = dossierDisplayName(dossier)
  return (
    <h1
      className="titlebar-no-drag min-w-0 truncate text-base font-semibold text-text-primary"
      title={name}
    >
      {name}
    </h1>
  )
}

interface DossierHeaderProps {
  dossier: DossierRef
  /** Anzahl zugeordneter Einträge; null, solange sie nicht geladen ist. */
  entryCount: number | null
}

/**
 * Zeile zuoberst im Inhalt der Dossier-Seite:
 * «Dossier-ID K7QF-2M9X · geboren 03.02.1978 · 9 Einträge». Zeigt den
 * gespeicherten Stand; ein noch nicht gespeicherter Entwurf steht nur im
 * Formular. Die Dossier-ID lässt sich mit einem Klick markieren (#260 AK 7).
 */
export function DossierHeader({ dossier, entryCount }: DossierHeaderProps): React.JSX.Element {
  const details = [
    dossier.birthDate ? `geboren ${formatSwissDate(dossier.birthDate)}` : null,
    entryCount === null ? null : entryCountLabel(entryCount)
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <p className="text-xs text-text-secondary">
      {dossier.publicId && (
        <>
          Dossier-ID <span className="select-all">{dossier.publicId}</span>
          {details && ' · '}
        </>
      )}
      {details}
    </p>
  )
}
