import { useRef } from 'react'
import { useNavigation } from '../../navigation/navigation'
import { useViewMode } from '../../viewMode/useViewMode'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { dossierLabel } from '../../utils/dossierFormat'
import { LinkPopoverButton } from './LinkPopoverButton'
import { WorkLinksPopover } from './WorkLinksPopover'
import { UnlinkButton } from './UnlinkButton'
import { useUnlink } from './useUnlink'
import { entryDetail, entryTitle } from './linkedEntry'
import type { LiteratureLinkTarget, LiteratureListItem } from '../../../../shared/types/Literature'

const LINK =
  'max-w-full text-left text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

interface Row {
  key: string
  target: LiteratureLinkTarget
  name: string
  detail?: string
  /** null: der Eintrag lässt sich noch nicht öffnen. */
  open: (() => void) | null
}

/** Tab «Verknüpfungen» der Leseseite (#279 AK 5). */
export function WorkLinksPanel({ work }: { work: LiteratureListItem }): React.JSX.Element {
  const { navigate } = useNavigation()
  const viewMode = useViewMode()
  const ambiguous = useAmbiguousDossierNames()
  const { announcement, unlink } = useUnlink()
  const listRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)

  const groups: { title: string; rows: Row[] }[] = [
    {
      title: 'Patientendossiers',
      rows: work.dossiers.map((dossier) => ({
        key: `dossier:${dossier.id}`,
        target: { kind: 'dossier', id: dossier.id },
        name: dossierLabel(dossier, ambiguous),
        open: () => navigate({ kind: 'dossier', dossierId: dossier.id })
      }))
    },
    {
      title: 'Sitzungen und PDF-Dokumente',
      rows: work.entries.map((entry) => ({
        key: `entry:${entry.id}`,
        target: { kind: 'session', id: entry.id },
        name: entryTitle(entry, viewMode),
        detail: entryDetail(entry),
        open:
          entry.status === 'review'
            ? () => navigate({ kind: 'session', sessionId: entry.id })
            : null
      }))
    }
  ]
  const shown = groups.filter((group) => group.rows.length > 0)

  return (
    <div ref={listRef} className="flex flex-col items-start gap-3 p-4">
      {shown.length === 0 && <p className="text-sm text-text-secondary">Noch nicht verknüpft.</p>}
      {shown.map((group) => (
        <section key={group.title} aria-label={group.title} className="w-full">
          <h3 className="mb-1 text-xs font-semibold text-text-tertiary">{group.title}</h3>
          <ul className="flex flex-col gap-2">
            {group.rows.map((row) => (
              <li key={row.key} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  {row.open ? (
                    <button type="button" className={LINK} onClick={row.open}>
                      {row.name}
                    </button>
                  ) : (
                    <p className="text-sm text-text-primary">{row.name}</p>
                  )}
                  {row.detail && <p className="text-xs text-text-tertiary">{row.detail}</p>}
                </div>
                <UnlinkButton
                  name={row.name}
                  listRef={listRef}
                  fallbackRef={addRef}
                  onUnlink={() => unlink(work.id, row.target, row.name)}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <LinkPopoverButton
        label="Verknüpfen"
        buttonRef={addRef}
        popover={(close) => <WorkLinksPopover work={work} onClose={close} />}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )
}
