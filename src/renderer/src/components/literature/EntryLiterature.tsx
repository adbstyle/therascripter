import { useRef } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useNavigation } from '../../navigation/navigation'
import { bylineOf } from '../../utils/literatureFormat'
import { LinkPopoverButton } from './LinkPopoverButton'
import { LinkLiteraturePopover } from './LinkLiteraturePopover'
import { UnlinkButton } from './UnlinkButton'
import { useUnlink } from './useUnlink'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/** Tab «Literatur» einer Sitzung bzw. eines PDF-Dokuments (#279 AK 1–3). */
export function EntryLiterature({
  sessionId,
  sessionLabel,
  onOpenChange
}: {
  sessionId: string
  /** Titel in der gewählten Ansicht. */
  sessionLabel: string
  onOpenChange?: (open: boolean) => void
}): React.JSX.Element {
  const { announcement, unlink } = useUnlink()
  const listRef = useRef<HTMLUListElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const works = useLiveQuery<LiteratureListItem[]>(
    () => window.api.literature.listForSession(sessionId),
    [(cb) => window.api.literature.onChanged(() => cb())],
    []
  )
  const target = { kind: 'session' as const, id: sessionId }

  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <LinkPopoverButton
        label="Literatur verknüpfen"
        buttonRef={addRef}
        onOpenChange={onOpenChange}
        popover={(close) => (
          <LinkLiteraturePopover target={target} targetLabel={sessionLabel} onClose={close} />
        )}
      />
      {works.error ? (
        <p role="alert" className="text-sm text-text-secondary">
          Die Fachliteratur konnte nicht geladen werden.
        </p>
      ) : works.data.length === 0 ? (
        !works.loading && (
          <p className="text-sm text-text-secondary">Noch keine Fachliteratur verknüpft.</p>
        )
      ) : (
        <ul ref={listRef} className="flex w-full flex-col gap-2">
          {works.data.map((work) => (
            <li key={work.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <WorkTitle work={work} />
                {bylineOf(work) && <p className="text-xs text-text-tertiary">{bylineOf(work)}</p>}
              </div>
              <UnlinkButton
                name={work.title}
                listRef={listRef}
                fallbackRef={addRef}
                onUnlink={() => unlink(work.id, target, work.title)}
              />
            </li>
          ))}
        </ul>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}

// Eigene Komponente: nur eine Zeile braucht die Navigation
function WorkTitle({ work }: { work: LiteratureListItem }): React.JSX.Element {
  const { navigate } = useNavigation()
  return (
    <button
      type="button"
      className="max-w-full text-left text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      onClick={() => navigate({ kind: 'literatureWork', workId: work.id })}
    >
      {work.title}
    </button>
  )
}
