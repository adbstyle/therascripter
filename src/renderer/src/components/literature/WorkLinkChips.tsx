import { useNavigation } from '../../navigation/navigation'
import { useViewMode } from '../../viewMode/useViewMode'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { dossierLabel } from '../../utils/dossierFormat'
import { entryKind, entryTitle } from './linkedEntry'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/** So viele Verknüpfungen stehen da, bevor «+n» den Rest nennt. */
const MAX_CHIPS = 3

const CHIP =
  'inline-flex max-w-full items-center rounded-full border border-border bg-surface-0 px-2 py-px text-xs leading-4 text-text-secondary'
const CHIP_BUTTON = `${CHIP} pointer-events-auto transition-colors hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`

/**
 * Verknüpfte Patientendossiers, dann Einträge eines Werks: auf der Karte der
 * Übersicht und im Kopf der Leseseite.
 */
export function WorkLinkChips({
  work,
  onMore,
  inline = false
}: {
  work: LiteratureListItem
  onMore: () => void
  /** Plaketten fliessen in der Zeile des Aufrufers (Kopf der Leseseite). */
  inline?: boolean
}): React.JSX.Element {
  const { navigate } = useNavigation()
  const viewMode = useViewMode()
  const ambiguous = useAmbiguousDossierNames()
  const chips = [
    ...work.dossiers.map((dossier) => ({
      key: `dossier:${dossier.id}`,
      label: dossierLabel(dossier, ambiguous),
      name: 'Patientendossier',
      open: () => navigate({ kind: 'dossier', dossierId: dossier.id }, { anchorId: work.id })
    })),
    ...work.entries.map((entry) => ({
      key: `entry:${entry.id}`,
      label: entryTitle(entry, viewMode),
      name: entryKind(entry.type),
      // Nur ein fertiger Eintrag lässt sich öffnen
      open:
        entry.status === 'review'
          ? () => navigate({ kind: 'session', sessionId: entry.id }, { anchorId: work.id })
          : null
    }))
  ]
  const hidden = chips.length - MAX_CHIPS

  return (
    <div
      role="group"
      aria-label="Verknüpfungen"
      className={
        inline
          ? 'contents'
          : 'pointer-events-none relative flex min-w-0 flex-wrap items-center gap-1.5'
      }
    >
      {chips.slice(0, MAX_CHIPS).map((chip) =>
        chip.open ? (
          <button
            key={chip.key}
            type="button"
            className={CHIP_BUTTON}
            onClick={chip.open}
            aria-label={`${chip.name} ${chip.label} öffnen`}
            title={chip.label}
          >
            <span className="truncate">{chip.label}</span>
          </button>
        ) : (
          <span key={chip.key} className={CHIP} title={chip.label}>
            <span className="truncate">{chip.label}</span>
          </span>
        )
      )}
      {hidden > 0 && (
        <button
          type="button"
          className={CHIP_BUTTON}
          onClick={onMore}
          aria-label={hidden === 1 ? '1 weitere Verknüpfung' : `${hidden} weitere Verknüpfungen`}
        >
          +{hidden}
        </button>
      )}
    </div>
  )
}
