import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import { formatSwissDate } from '../../../../shared/utils/calendar-date'
import { ambiguousDossierNames, dossierListName, dossierNameKey } from '../../utils/dossierFormat'
import { setRead, setWrite, type AiRightsMap } from './aiRights'
import { AI_RIGHTS_TEXTS as T } from './aiTexts'

interface AiRightsTableProps {
  dossiers: readonly DossierListItem[]
  rights: AiRightsMap
  /** Bekommt eine Änderungsfunktion, damit die Zeilen nicht bei jedem Klick alle neu rendern. */
  onChange: (change: (rights: AiRightsMap) => AiRightsMap) => void
  /** Zugänglicher Name, falls mehrere Tabellen auf der Seite stehen. */
  label?: string
}

const CHECKBOX =
  'h-4 w-4 shrink-0 accent-primary-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2'
/** Die ganze Zelle schaltet, nicht nur das Kästchen. */
const CELL_LABEL = 'flex cursor-pointer justify-center px-2 py-2'

/**
 * Tabelle «Patientendossier, Dossier-ID, Lesen, Schreiben» mit «Alle» je
 * Spalte (#260 AK 3). Ohne eigenen Zustand, damit auch das Ändern einer
 * bestehenden Verbindung (#240) sie verwenden kann.
 */
export function AiRightsTable({
  dossiers,
  rights,
  onChange,
  label = T.tableLabel
}: AiRightsTableProps): React.JSX.Element {
  const ambiguous = useMemo(() => ambiguousDossierNames(dossiers), [dossiers])
  const readable = dossiers.filter((d) => rights.has(d.id)).length
  const writable = dossiers.filter((d) => rights.get(d.id) === 'write').length
  const allIds = (): string[] => dossiers.map((d) => d.id)

  const toggleRead = useCallback(
    (id: string, on: boolean) => onChange((prev) => setRead(prev, [id], on)),
    [onChange]
  )
  const toggleWrite = useCallback(
    (id: string, on: boolean) => onChange((prev) => setWrite(prev, [id], on)),
    [onChange]
  )

  return (
    <div className="space-y-2">
      <table aria-label={label} className="w-full table-fixed text-sm">
        <thead>
          <tr className="text-left text-xs font-semibold text-text-secondary">
            <th scope="col" className="py-2 pr-2 align-bottom font-semibold">
              {T.name}
            </th>
            <th scope="col" className="w-28 py-2 pr-2 align-bottom font-semibold">
              {T.dossierId}
            </th>
            <th scope="col" className="w-24 py-2 text-center align-bottom font-semibold">
              <span className="block">{T.read}</span>
              <AllCheckbox
                label={T.allRead}
                checked={readable === dossiers.length}
                partly={readable > 0}
                onChange={(on) => onChange((prev) => setRead(prev, allIds(), on))}
              />
            </th>
            <th scope="col" className="w-24 py-2 text-center align-bottom font-semibold">
              <span className="block">{T.write}</span>
              <AllCheckbox
                label={T.allWrite}
                checked={writable === dossiers.length}
                partly={writable > 0}
                onChange={(on) => onChange((prev) => setWrite(prev, allIds(), on))}
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {dossiers.map((dossier) => (
            <RightsRow
              key={dossier.id}
              dossier={dossier}
              // Gleichnamige zuerst am Geburtsdatum; die Dossier-ID steht in der Spalte daneben
              birthDate={ambiguous.has(dossierNameKey(dossier)) ? dossier.birthDate : null}
              read={rights.has(dossier.id)}
              write={rights.get(dossier.id) === 'write'}
              onRead={toggleRead}
              onWrite={toggleWrite}
            />
          ))}
        </tbody>
      </table>
      <p className="text-xs text-text-secondary">{T.hint}</p>
    </div>
  )
}

function AllCheckbox({
  label,
  checked,
  partly,
  onChange
}: {
  label: string
  checked: boolean
  partly: boolean
  onChange: (on: boolean) => void
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  // `indeterminate` gibt es nur als Eigenschaft, nicht als Attribut; der
  // Browser setzt sie bei jedem Klick zurück, deshalb nach jedem Rendern
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partly && !checked
  })
  return (
    <label className="mt-1 flex cursor-pointer items-center justify-center gap-1 font-normal">
      <input
        ref={ref}
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={CHECKBOX}
      />
      <span aria-hidden="true">{T.all}</span>
    </label>
  )
}

const RightsRow = memo(function RightsRow({
  dossier,
  birthDate,
  read,
  write,
  onRead,
  onWrite
}: {
  dossier: DossierListItem
  birthDate: string | null
  read: boolean
  write: boolean
  onRead: (id: string, on: boolean) => void
  onWrite: (id: string, on: boolean) => void
}): React.JSX.Element {
  const name = dossierListName(dossier)
  // Eindeutiger zugänglicher Name, auch bei gleichnamigen Personen
  const accessibleName = `${name} (${dossier.publicId})`
  return (
    <tr className="border-t border-border">
      <th scope="row" className="py-2 pr-2 text-left font-normal">
        {/* Nie abschneiden: an gekürzten Namen wären zwei Personen nicht zu unterscheiden */}
        <span className="block break-words text-text-primary">{name}</span>
        {birthDate && (
          <span className="block text-xs text-text-tertiary">{formatSwissDate(birthDate)}</span>
        )}
      </th>
      <td className="py-2 pr-2 font-mono text-xs text-text-secondary">{dossier.publicId}</td>
      <td>
        <label className={CELL_LABEL}>
          <input
            type="checkbox"
            aria-label={T.readOne(accessibleName)}
            checked={read}
            onChange={(e) => onRead(dossier.id, e.target.checked)}
            className={CHECKBOX}
          />
        </label>
      </td>
      <td>
        <label className={CELL_LABEL}>
          <input
            type="checkbox"
            aria-label={T.writeOne(accessibleName)}
            checked={write}
            onChange={(e) => onWrite(dossier.id, e.target.checked)}
            className={CHECKBOX}
          />
        </label>
      </td>
    </tr>
  )
})
