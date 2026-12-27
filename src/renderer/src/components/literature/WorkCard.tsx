import { memo } from 'react'
import { startOfDay } from '../../hooks/useStartOfToday'
import { formatCardTimestamp } from '../../utils/sessionDates'
import { bylineOf } from '../../utils/literatureFormat'
import { EntryCard } from '../entry/EntryCard'
import { WorkStatus } from './WorkStatus'
import { WorkLinkChips } from './WorkLinkChips'
import { LITERATURE_TITLE } from '../../../../shared/literature-config'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

interface WorkCardProps {
  work: LiteratureListItem
  /** Beginn des aktuellen Tags (ms), siehe SessionCard. */
  today?: number
  onOpen: (workId: string, tab?: 'links') => void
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
          <WorkLinkChips work={work} onMore={() => onOpen(work.id, 'links')} />
        ) : undefined
      }
      data-anchor-id={work.id}
    />
  )
})
