import { memo } from 'react'
import { useNavigation } from '../../navigation/navigation'
import { useViewMode } from '../../viewMode/useViewMode'
import { sessionTitleIn } from '../../viewMode/sessionText'
import { startOfDay } from '../../hooks/useStartOfToday'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { formatCardTimestamp } from '../../utils/sessionDates'
import { dossierLabel } from '../../utils/dossierFormat'
import { bylineOf } from '../../utils/literatureFormat'
import { EntryCard } from '../entry/EntryCard'
import { WorkStatus } from './WorkStatus'
import { LITERATURE_TITLE } from '../../../../shared/literature-config'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/** Verknüpfungen auf der Karte, bevor «+n» den Rest nennt. */
const MAX_CHIPS = 3

const CHIP =
  'inline-flex max-w-full items-center rounded-full border border-border bg-surface-0 px-2 py-px text-xs leading-4 text-text-secondary'
const CHIP_BUTTON = `${CHIP} pointer-events-auto transition-colors hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`

interface WorkCardProps {
  work: LiteratureListItem
  /** Beginn des aktuellen Tags (ms), siehe SessionCard. */
  today?: number
  onOpen: (workId: string) => void
  /** Ohne: kein Papierkorb. */
  onRemove?: (workId: string) => void
}

/** Werk in der Übersicht der Fachliteratur (#278); auch unfertige lassen sich öffnen. */
export const WorkCard = memo(function WorkCard({
  work,
  today,
  onOpen,
  onRemove
}: WorkCardProps): React.JSX.Element {
  return (
    <EntryCard
      kind="work"
      kindLabel={LITERATURE_TITLE}
      title={work.title}
      createdAt={work.createdAt}
      timeText={formatCardTimestamp(work.createdAt, today ?? startOfDay())}
      onOpen={() => onOpen(work.id)}
      onDelete={onRemove && (() => onRemove(work.id))}
      deleteLabel={`«${work.title}» entfernen`}
      deleteTitle="Werk entfernen"
      text={bylineOf(work)}
      status={<WorkStatus item={work} />}
      dossiers={
        work.dossiers.length + work.entries.length > 0 ? (
          <WorkLinks work={work} onOpen={onOpen} />
        ) : undefined
      }
      data-anchor-id={work.id}
    />
  )
})

/** Verknüpfte Patientendossiers, dann Einträge; bearbeitet werden sie auf der Leseseite. */
function WorkLinks({
  work,
  onOpen
}: {
  work: LiteratureListItem
  onOpen: (workId: string) => void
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
      label: sessionTitleIn(entry, viewMode),
      name: entry.type === 'pdf' ? 'PDF-Dokument' : 'Sitzung',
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
      className="pointer-events-none relative flex min-w-0 flex-wrap items-center gap-1.5"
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
          onClick={() => onOpen(work.id)}
          aria-label={hidden === 1 ? '1 weitere Verknüpfung' : `${hidden} weitere Verknüpfungen`}
        >
          +{hidden}
        </button>
      )}
    </div>
  )
}
