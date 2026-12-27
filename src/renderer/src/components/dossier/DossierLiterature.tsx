import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useNavigation } from '../../navigation/navigation'
import { useViewMode } from '../../viewMode/useViewMode'
import { bylineOf, workStatus } from '../../utils/literatureFormat'
import { formatSwissDate } from '../../../../shared/utils/calendar-date'
import { LinkPopoverButton } from '../literature/LinkPopoverButton'
import { LinkLiteraturePopover } from '../literature/LinkLiteraturePopover'
import { UnlinkButton } from '../literature/UnlinkButton'
import { useUnlink } from '../literature/useUnlink'
import { entryTitle } from '../literature/linkedEntry'
import type {
  DossierLiteratureItem,
  LiteratureLinkedEntry
} from '../../../../shared/types/Literature'

/** Ab drei Einträgen nennt die Herkunft nur so viele, bis sie aufgeklappt wird. */
const MAX_VIA = 2

const LINK =
  'max-w-full text-left text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const ORIGIN_LINK =
  'text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/**
 * Tab «Literatur» eines Patientendossiers (#279 AK 1–4): direkt und über
 * Sitzungen bzw. PDF-Dokumente verknüpfte Werke in einer Liste mit Herkunft.
 */
export function DossierLiterature({
  dossierId,
  dossierName
}: {
  dossierId: string
  dossierName: string
}): React.JSX.Element {
  const { navigate } = useNavigation()
  const viewMode = useViewMode()
  const { announcement, unlink } = useUnlink()
  const listRef = useRef<HTMLUListElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const works = useLiveQuery<DossierLiteratureItem[]>(
    () => window.api.literature.listForDossier(dossierId),
    [
      (cb) => window.api.literature.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    []
  )
  const sorted = useMemo(
    () => [...works.data].sort((a, b) => a.title.localeCompare(b.title, 'de-CH')),
    [works.data]
  )
  const target = { kind: 'dossier' as const, id: dossierId }

  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <LinkPopoverButton
        label="Verknüpfen"
        buttonRef={addRef}
        popover={(close) => (
          <LinkLiteraturePopover target={target} targetLabel={dossierName} onClose={close} />
        )}
      />
      {works.error ? (
        <p role="alert" className="text-sm text-text-secondary">
          Die Fachliteratur konnte nicht geladen werden.
        </p>
      ) : sorted.length === 0 ? (
        !works.loading && (
          <p className="text-sm text-text-secondary">Noch keine Fachliteratur verknüpft.</p>
        )
      ) : (
        <ul ref={listRef} className="flex w-full flex-col gap-3">
          {sorted.map((work) => {
            const status = workStatus(work)
            return (
              <li key={work.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className={LINK}
                    onClick={() => navigate({ kind: 'literatureWork', workId: work.id })}
                  >
                    {work.title}
                  </button>
                  {bylineOf(work) && <p className="text-xs text-text-tertiary">{bylineOf(work)}</p>}
                  {status.tone !== 'ok' && (
                    <p className="text-xs text-text-secondary">{status.text}</p>
                  )}
                  {work.via.length > 0 && <Origin entries={work.via} />}
                </div>
                {work.direct && (
                  <UnlinkButton
                    name={work.title}
                    listRef={listRef}
                    fallbackRef={addRef}
                    onUnlink={() => unlink(work.id, target, work.title, unlinked(work))}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  )

  /** Bleibt das Werk über Einträge sichtbar, nennt die Ansage sie. */
  function unlinked(work: DossierLiteratureItem): string | undefined {
    if (work.via.length === 0) return undefined
    const through = work.via.map((entry) => `«${entryTitle(entry, viewMode)}»`).join(', ')
    return `Direkte Verknüpfung gelöst. Das Werk bleibt über ${through} sichtbar.`
  }
}

/** «Über «Erstgespräch», 12.03.2026»: jeder Eintrag führt dorthin. */
function Origin({ entries }: { entries: LiteratureLinkedEntry[] }): React.JSX.Element {
  const { navigate } = useNavigation()
  const viewMode = useViewMode()
  const [expanded, setExpanded] = useState(false)
  const shown = expanded || entries.length <= MAX_VIA ? entries : entries.slice(0, MAX_VIA)
  const rest = entries.length - shown.length

  return (
    <ul className="text-xs text-text-secondary">
      {shown.map((entry) => {
        const title = entryTitle(entry, viewMode)
        return (
          <li key={entry.id}>
            Über{' '}
            {entry.status === 'review' ? (
              <button
                type="button"
                className={ORIGIN_LINK}
                onClick={() => navigate({ kind: 'session', sessionId: entry.id })}
              >
                «{title}»
              </button>
            ) : (
              <span>«{title}»</span>
            )}
            , {formatSwissDate(entry.sortDay)}
          </li>
        )
      })}
      {rest > 0 && (
        <li>
          <button
            type="button"
            className={ORIGIN_LINK}
            aria-expanded={false}
            onClick={() => setExpanded(true)}
          >
            und {rest} weitere
          </button>
        </li>
      )}
    </ul>
  )
}
