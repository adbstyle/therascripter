import { useCallback, useMemo } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useToast } from '../../hooks/useToast'
import { useViewMode } from '../../viewMode/useViewMode'
import { filterDossiers, prepareDossierFilter } from '../../utils/dossierFilter'
import { dossierIdentification, dossierListName } from '../../utils/dossierFormat'
import { normalizeDossierKey } from '../../../../shared/utils/dossier-normalize'
import { CheckboxPopover } from '../common/CheckboxPopover'
import type { CheckboxPopoverItem } from '../common/CheckboxPopover'
import { importDayIso } from '../../utils/sessionDates'
import { entryDetail, entryTitle } from './linkedEntry'
import { useLinkFootnote } from './linkFootnote'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import type { LiteratureLinkTarget, LiteratureListItem } from '../../../../shared/types/Literature'
import type { SessionListItem } from '../../../../shared/types/Dossier'

const DOSSIER = 'dossier:'
const SESSION = 'session:'

function targetOf(itemId: string): LiteratureLinkTarget {
  return itemId.startsWith(DOSSIER)
    ? { kind: 'dossier', id: itemId.slice(DOSSIER.length) }
    : { kind: 'session', id: itemId.slice(SESSION.length) }
}

/** Patientendossiers, Sitzungen und PDF-Dokumente zu einem Werk wählen (#279 AK 5). */
export function WorkLinksPopover({
  work,
  onClose
}: {
  work: LiteratureListItem
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const viewMode = useViewMode()
  const footnote = useLinkFootnote()
  const dossiers = useLiveQuery<DossierListItem[]>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    []
  )
  const sessions = useLiveQuery<SessionListItem[]>(
    () => window.api.sessions.list(),
    [(cb) => window.api.sessions.onChanged(() => cb())],
    []
  )

  const checkedIds = useMemo(
    () =>
      new Set([
        ...work.dossiers.map((dossier) => `${DOSSIER}${dossier.id}`),
        ...work.entries.map((entry) => `${SESSION}${entry.id}`)
      ]),
    [work.dossiers, work.entries]
  )

  const groups = useMemo(
    () => [
      {
        id: 'dossiers',
        title: 'Patientendossiers',
        empty: 'Noch keine Patientendossiers.',
        items: dossiers.data.map((dossier): CheckboxPopoverItem => {
          const identification = dossierIdentification(dossier)
          const name = dossierListName(dossier)
          return {
            id: `${DOSSIER}${dossier.id}`,
            name,
            detail: identification || undefined,
            accessibleName: identification ? `${name} (${identification})` : name
          }
        })
      },
      {
        id: 'entries',
        title: 'Sitzungen und PDF-Dokumente',
        empty: 'Noch keine Sitzungen und PDF-Dokumente.',
        items: sessions.data.map((session): CheckboxPopoverItem => {
          const name = entryTitle(session, viewMode)
          const detail = entryDetail({
            type: session.type,
            status: session.status,
            sortDay: sortDayOf(session)
          })
          return {
            id: `${SESSION}${session.id}`,
            name,
            detail,
            accessibleName: `${name} (${detail})`
          }
        })
      }
    ],
    [dossiers.data, sessions.data, viewMode]
  )

  const prepared = useMemo(() => prepareDossierFilter(dossiers.data), [dossiers.data])
  // Einträge werden nur nach dem gesucht, was die Zeile zeigt: ein Treffer im
  // verborgenen Klartexttitel verriete ihn
  const filter = useCallback(
    (all: CheckboxPopoverItem[], query: string) => {
      const matches = new Set(filterDossiers(prepared, query).map((d) => `${DOSSIER}${d.id}`))
      const words = normalizeDossierKey(query).split(/\s+/).filter(Boolean)
      return all.filter((item) => {
        if (item.id.startsWith(DOSSIER)) return matches.has(item.id)
        const shown = normalizeDossierKey(`${item.name} ${item.detail ?? ''}`)
        return words.every((word) => shown.includes(word))
      })
    },
    [prepared]
  )

  const nameOf = (itemId: string): string =>
    groups.flatMap((group) => group.items).find((item) => item.id === itemId)?.name ?? ''

  async function toggle(itemId: string, next: boolean): Promise<boolean> {
    const name = nameOf(itemId)
    let ok = false
    try {
      const api = window.api.literature
      const target = targetOf(itemId)
      ok = (next ? await api.link(work.id, target) : await api.unlink(work.id, target)).ok
    } catch {
      ok = false
    }
    if (!ok) {
      toast.error(
        next
          ? `«${name}» konnte nicht verknüpft werden.`
          : `Die Verknüpfung mit «${name}» konnte nicht gelöst werden.`
      )
    }
    return ok
  }

  function announce(item: CheckboxPopoverItem, next: boolean, ok: boolean): string {
    if (ok) return next ? `«${item.name}» verknüpft.` : `Verknüpfung mit «${item.name}» gelöst.`
    return next
      ? `«${item.name}» konnte nicht verknüpft werden.`
      : `Verknüpfung mit «${item.name}» konnte nicht gelöst werden.`
  }

  return (
    <CheckboxPopover
      heading={`«${work.title}» verknüpfen`}
      searchLabel="Dossier oder Eintrag suchen"
      groups={groups}
      checkedIds={checkedIds}
      loading={
        (dossiers.loading && dossiers.data.length === 0) ||
        (sessions.loading && sessions.data.length === 0)
      }
      onToggle={toggle}
      announce={announce}
      filter={filter}
      noMatch={(query) => `Nichts passt zu «${query}».`}
      footnote={footnote}
      onClose={onClose}
    />
  )
}

/** Tag wie im Verlauf: beim PDF das Dokumentdatum, sonst der lokale Tag. */
function sortDayOf(session: SessionListItem): string {
  return (session.type === 'pdf' && session.documentDate) || importDayIso(session.createdAt)
}
