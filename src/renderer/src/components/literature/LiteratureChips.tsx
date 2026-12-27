import { useState } from 'react'
import { BookOpen } from 'lucide-react'
import { useNavigation } from '../../navigation/navigation'
import type { LiteratureRef } from '../../../../shared/types/Literature'

/** So viele Werke zeigt eine Karte, bevor «+n» die übrigen nennt. */
const MAX_CARD_CHIPS = 2

const CHIP =
  'pointer-events-auto inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-0 px-2 py-px text-xs leading-4 text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/**
 * Verknüpfte Werke in der Fusszeile einer Karte (#279). «+n» klappt die übrigen
 * an Ort auf: auch ein Eintrag, der sich noch nicht öffnen lässt, zeigt so alle.
 */
export function LiteratureChips({
  works,
  anchorId
}: {
  works: LiteratureRef[]
  /** Karte, zu der «Zurück» führt. */
  anchorId: string
}): React.JSX.Element | null {
  const { navigate } = useNavigation()
  const [expanded, setExpanded] = useState(false)
  if (works.length === 0) return null
  const shown = expanded ? works : works.slice(0, MAX_CARD_CHIPS)
  const hidden = works.length - MAX_CARD_CHIPS

  return (
    <div
      role="group"
      aria-label="Fachliteratur"
      className="pointer-events-none relative flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {shown.map((work) => (
        <button
          key={work.id}
          type="button"
          className={CHIP}
          onClick={() => navigate({ kind: 'literatureWork', workId: work.id }, { anchorId })}
          aria-label={`Werk «${work.title}» öffnen`}
          title={work.title}
        >
          <BookOpen className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          <span className="max-w-[24ch] truncate">{work.title}</span>
        </button>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className={CHIP}
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-label={
            expanded
              ? 'Weniger Werke zeigen'
              : hidden === 1
                ? '1 weiteres Werk'
                : `${hidden} weitere Werke`
          }
        >
          {expanded ? 'Weniger' : `+${hidden}`}
        </button>
      )}
    </div>
  )
}
