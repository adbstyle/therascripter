import { useEffect, useId, useRef, useState } from 'react'
import { useLiveQuery, type LiveQueryEvent } from '../../hooks/useLiveQuery'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { dossierLabel } from '../../utils/dossierFormat'
import { FULL_TIMESTAMP_FORMAT, TIMESTAMP_SECONDS_FORMAT } from '../../utils/sessionDates'
import { settingsButton } from '../settings/settingsStyles'
import { sessionTitleIn } from '../../viewMode/sessionText'
import { useViewMode } from '../../viewMode/useViewMode'
import { entryDateLabel } from '../../../../shared/utils/sessionMarkdown'
import type { AiAccess, AiAccessPage } from '../../../../shared/types/AiAccess'
import { AI_ACCESS_KINDS, AI_ACCESS_TEXTS as T } from './aiTexts'

/** Ab so vielen Objekten steht zuerst nur ihre Anzahl da. */
const SHOWN_AT_ONCE = 5

const onWindowFocus: LiveQueryEvent = (callback) => {
  window.addEventListener('focus', callback)
  return () => window.removeEventListener('focus', callback)
}

/** Löst die IDs eines Zugriffs in die Namen von heute auf; Titel nur als sichtbarer Text. */
function useObjectNames(page: AiAccessPage): (access: AiAccess) => string[] {
  const viewMode = useViewMode()
  const ambiguous = useAmbiguousDossierNames()
  const entries = new Map(page.entries.map((entry) => [entry.id, entry]))
  const dossiers = new Map(page.dossiers.map((dossier) => [dossier.publicId, dossier]))
  const notes = new Map(page.notes.map((note) => [note.id, note]))
  const works = new Map(page.works.map((work) => [work.id, work]))
  const workLabel = (id: string): string => {
    const work = works.get(id)
    if (!work) return T.removedWork
    const details = [work.author, work.year].filter(Boolean).join(', ')
    return `«${work.title}»${details ? ` (${details})` : ''}`
  }

  return ({ objects }) => [
    ...(objects.dossiers ?? []).map((publicId) => {
      const dossier = dossiers.get(publicId)
      return dossier ? dossierLabel(dossier, ambiguous) : T.deletedDossier(publicId)
    }),
    ...(objects.entries ?? []).map((id) => {
      const entry = entries.get(id)
      if (!entry) return T.deletedEntry
      const label = entryDateLabel(entry.type, entry.day)
      const title = sessionTitleIn(
        { title: entry.title, titlePlain: entry.titlePlain ?? undefined },
        viewMode
      )
      return title ? `${label}: ${title}` : label
    }),
    ...(objects.notes ?? []).map((id) => {
      const note = notes.get(id)
      return note ? T.note(FULL_TIMESTAMP_FORMAT.format(new Date(note.createdAt))) : T.deletedNote
    }),
    ...(objects.works ?? []).map((id) => T.workText(workLabel(id))),
    ...(objects.workInfos ?? []).map((id) => T.workInfo(workLabel(id)))
  ]
}

function Objects({ names }: { names: string[] }): React.JSX.Element {
  return (
    <ul className="list-disc pl-5">
      {names.map((name, index) => (
        <li key={index} className="break-words">
          {name}
        </li>
      ))}
    </ul>
  )
}

function AccessRow({ access, names }: { access: AiAccess; names: string[] }): React.JSX.Element {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const kind = Object.hasOwn(AI_ACCESS_KINDS, access.tool) ? AI_ACCESS_KINDS[access.tool] : null
  const effect =
    names.length === 0
      ? T.none
      : access.changed
        ? T.changed
        : kind?.writes
          ? T.unchanged
          : T.received

  return (
    <li className="rounded-md border border-border px-3 py-2 text-sm text-text-secondary">
      <p className="text-xs text-text-tertiary">
        <time dateTime={access.at}>{TIMESTAMP_SECONDS_FORMAT.format(new Date(access.at))}</time>
      </p>
      <p className="font-semibold text-text-primary">{kind?.label ?? T.otherKind}</p>
      <p>{effect}</p>
      {names.length > SHOWN_AT_ONCE ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((value) => !value)}
            className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {T.counts(access.objects)}
          </button>
          <div id={listId}>{open && <Objects names={names} />}</div>
        </>
      ) : (
        names.length > 0 && <Objects names={names} />
      )}
    </li>
  )
}

function Accesses({ page }: { page: AiAccessPage }): React.JSX.Element {
  const namesOf = useObjectNames(page)
  if (page.accesses.length === 0) return <p className="text-sm text-text-secondary">{T.empty}</p>
  return (
    <ul className="grid gap-2">
      {page.accesses.map((access) => (
        <AccessRow key={access.id} access={access} names={namesOf(access)} />
      ))}
    </ul>
  )
}

interface AiAccessLogProps {
  connectionId: string
  name: string
}

/**
 * Zugriffsprotokoll einer Verbindung (#266). Nachgeladen wird bei geänderten
 * Sitzungen, Dossiers und Werken und bei Fensterfokus, nicht bei jedem Zugriff.
 */
export function AiAccessLog({ connectionId, name }: AiAccessLogProps): React.JSX.Element {
  /** Je Blättern die ID der letzten Zeile der vorigen Seite. */
  const [cursors, setCursors] = useState<number[]>([])
  const before = cursors.at(-1) ?? null
  const { data, error, refresh } = useLiveQuery<{
    before: number | null
    page: AiAccessPage
  } | null>(
    async () => ({ before, page: await window.api.ai.accessLog(connectionId, before) }),
    [
      window.api.sessions.onChanged,
      window.api.dossiers.onChanged,
      window.api.literature.onChanged,
      onWindowFocus
    ],
    null
  )
  const requested = useRef(before)
  useEffect(() => {
    if (requested.current === before) return
    requested.current = before
    void refresh()
  }, [before, refresh])

  const headingRef = useRef<HTMLHeadingElement>(null)
  // Bis die gewählte Seite da ist: rasche Klicks übersprängen sonst eine
  const busy = data?.before !== before
  const turnTo = (next: number[]): void => {
    if (busy) return
    setCursors(next)
    headingRef.current?.focus()
  }

  const content = (): React.JSX.Element => {
    if (error) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-text-secondary">
            {T.loadFailed}
          </p>
          <button
            type="button"
            className={`${settingsButton} aria-disabled:opacity-50`}
            onClick={() => void refresh()}
          >
            {T.retry}
          </button>
        </div>
      )
    }
    if (!data) return <p className="text-sm text-text-secondary">{T.loading}</p>
    const { page } = data
    return (
      <>
        <Accesses page={page} />
        {(cursors.length > 0 || page.hasOlder) && (
          <div className="flex flex-wrap gap-2">
            {cursors.length > 0 && (
              <button
                type="button"
                className={`${settingsButton} aria-disabled:opacity-50`}
                aria-disabled={busy}
                onClick={() => turnTo(cursors.slice(0, -1))}
              >
                {T.newer}
              </button>
            )}
            {page.hasOlder && (
              <button
                type="button"
                className={`${settingsButton} aria-disabled:opacity-50`}
                aria-disabled={busy}
                onClick={() => turnTo([...cursors, page.accesses.at(-1)!.id])}
              >
                {T.older}
              </button>
            )}
          </div>
        )}
      </>
    )
  }

  return (
    <div className="space-y-2">
      <h4
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-semibold text-text-primary focus:outline-none"
      >
        {T.heading(name)}
      </h4>
      <p className="text-xs text-text-secondary">{T.intro}</p>
      {content()}
    </div>
  )
}
