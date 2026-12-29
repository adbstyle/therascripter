import { memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { BookUser, Trash2 } from 'lucide-react'
import { DeleteDossierDialog } from '../components/dossier/DeleteDossierDialog'
import { AddButton } from '../components/overview/AddButton'
import { FilterMenu } from '../components/overview/FilterMenu'
import { OverviewBar } from '../components/overview/OverviewBar'
import { OverviewPage } from '../components/overview/OverviewPage'
import { OverviewRow } from '../components/overview/OverviewRow'
import {
  EmptyOverview,
  LoadError,
  Loading,
  NoMatches,
  ResultCount,
  SearchInTexts
} from '../components/overview/OverviewStates'
import { useNavigation } from '../navigation/navigation'
import { useWorkspaceActions } from '../contexts/workspaceActions'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useOverviewReveal } from '../hooks/useOverviewReveal'
import { useStartOfToday } from '../hooks/useStartOfToday'
import { useToast } from '../hooks/useToast'
import { discardDossierDraft } from '../stores/dossierDrafts'
import { openSearchModalWith } from '../stores/searchSession'
import {
  clearedDossiersView,
  clearNarrowing,
  dossiersViewStore,
  updateView,
  useOverviewStore,
  type DossiersView
} from '../stores/overviews'
import {
  isDossiersNarrowed,
  matchesDossier,
  prepareOverviewDossiers,
  sortDossiers
} from '../utils/overviewDossiers'
import { queryWords } from '../utils/wordMatch'
import { dossierListName, entryCountLabel, lastEntryLabel } from '../utils/dossierFormat'
import { shareById } from '../utils/shareById'
import { formatSwissDate, localTodayIso } from '../../../shared/utils/calendar-date'
import type { DossierListItem } from '../../../shared/types/Dossier'

const EMPTY: DossierListItem[] = []

const TABS: { value: DossiersView['tab']; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'empty', label: 'Ohne Einträge' }
]
const SORTS: { value: DossiersView['sort']; label: string }[] = [
  { value: 'recent', label: 'Jüngster Eintrag' },
  { value: 'name', label: 'Nachname A–Z' },
  { value: 'count', label: 'Meiste Einträge' }
]

/**
 * Übersicht «Patientendossiers» (Epic «Übersichten»): nach Name oder
 * Dossier-ID finden, auf solche ohne Einträge eingrenzen und sortieren. Lädt
 * bei `dossiers:changed` und `sessions:changed` nach. Bewusst ohne Diagnosen —
 * die Liste ist auch bei geteiltem Bildschirm unbedenklich.
 */
export default function DossiersPage(): React.JSX.Element {
  const { navigate } = useNavigation()
  const { openNewDossier } = useWorkspaceActions()
  const toast = useToast()
  const [shared] = useState(() => ({ current: EMPTY }))
  const { data, loading, error, refresh } = useLiveQuery(
    async () => (shared.current = shareById(shared.current, await window.api.dossiers.list())),
    [
      (cb) => window.api.dossiers.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb())
    ],
    EMPTY
  )
  const startOfToday = useStartOfToday()
  const todayIso = useMemo(() => localTodayIso(new Date(startOfToday)), [startOfToday])

  const view = useOverviewStore(dossiersViewStore)
  const prepared = useMemo(() => prepareOverviewDossiers(data), [data])
  const sorted = useMemo(() => sortDossiers(prepared, view.sort), [prepared, view.sort])
  const hidden = useOverviewReveal('dossiers', prepared, (dossier) =>
    matchesDossier(dossier, view, queryWords(view.query))
  )
  // Tippen bleibt flüssig; ein geleertes Feld gilt sofort
  const deferredQuery = useDeferredValue(view.query)
  const query = view.query === '' ? '' : deferredQuery
  const applied = useMemo(
    () => (hidden ? clearedDossiersView(view) : { ...view, query }),
    [hidden, view, query]
  )
  const visible = useMemo(() => {
    const words = queryWords(applied.query)
    return sorted.filter((dossier) => matchesDossier(dossier, applied, words))
  }, [sorted, applied])

  const [deleteId, setDeleteId] = useState<string | null>(null)

  // Die Herkunftszeile merkt sich der Verlaufseintrag dieser Seite (‹ hebt sie hervor)
  const openDossier = useCallback(
    (dossierId: string) => navigate({ kind: 'dossier', dossierId }, { anchorId: dossierId }),
    [navigate]
  )

  // Pfeiltasten bewegen den Fokus durch die Zeilen; vom Suchfeld aus ↓ in die erste Zeile
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const rows = (): HTMLElement[] =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-row-open]') ?? [])
  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const all = rows()
    const index = all.indexOf(event.target as HTMLElement)
    if (index < 0) return
    event.preventDefault()
    const next = index + (event.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) searchRef.current?.focus()
    else all[Math.min(next, all.length - 1)].focus()
  }

  const total = data.length
  const failed = error != null && total === 0
  const narrowed = isDossiersNarrowed(applied)
  const patch = (next: Partial<DossiersView>): void => updateView(dossiersViewStore, next)
  const term = applied.query.trim()

  return (
    <>
      <OverviewPage
        title="Patientendossiers"
        total={loading || failed ? undefined : total}
        ready={!loading}
        bar={
          <OverviewBar
            controls={
              !loading && total > 0
                ? {
                    tabs: TABS,
                    tabsLabel: 'Auswahl',
                    tab: applied.tab,
                    onTab: (tab) => patch({ tab }),
                    query: hidden ? '' : view.query,
                    onQuery: (next) => patch({ query: next }),
                    searchLabel: 'Name oder ID filtern',
                    inputRef: searchRef,
                    onArrowDown: () => rows()[0]?.focus(),
                    filter: (
                      <FilterMenu
                        sort={{
                          value: view.sort,
                          options: SORTS,
                          onChange: (sort) => patch({ sort: sort as DossiersView['sort'] })
                        }}
                      />
                    )
                  }
                : undefined
            }
            add={
              <AddButton
                label="Neues Patientendossier"
                actions={[
                  { label: 'Neues Patientendossier', icon: BookUser, onSelect: openNewDossier }
                ]}
              />
            }
          />
        }
      >
        {loading ? (
          <Loading />
        ) : failed ? (
          <LoadError
            title="Patientendossiers konnten nicht geladen werden"
            onRetry={() => void refresh()}
          />
        ) : total === 0 ? (
          <EmptyOverview
            icon={BookUser}
            title="Noch keine Patientendossiers"
            text="Ein Patientendossier bündelt alle Sitzungen und PDF-Dokumente einer Person. Legen Sie es mit Vor- und Nachnamen an; weitere Angaben sind freiwillig."
            actions={[
              { label: 'Neues Patientendossier', icon: BookUser, onSelect: openNewDossier }
            ]}
          />
        ) : (
          <>
            <ResultCount
              text={
                narrowed
                  ? `${visible.length} von ${total} ${total === 1 ? 'Patientendossier' : 'Patientendossiers'}`
                  : ''
              }
            />
            <div ref={listRef} className="flex flex-col" onKeyDown={onListKeyDown}>
              {visible.map((dossier) => (
                <DossierRow
                  key={dossier.id}
                  dossier={dossier.item}
                  todayIso={todayIso}
                  onOpen={openDossier}
                  onDelete={setDeleteId}
                />
              ))}
            </div>
            {visible.length === 0 && (
              <NoMatches
                text={
                  term
                    ? `Kein Patientendossier passt zu «${term}».`
                    : 'Jedes Patientendossier hat Einträge.'
                }
                onReset={() => clearNarrowing('dossiers')}
              />
            )}
            {term && (
              <SearchInTexts
                text={`«${term}» in allen Texten suchen`}
                onClick={() => openSearchModalWith(term)}
              />
            )}
          </>
        )}
      </OverviewPage>

      {deleteId && (
        <DeleteDossierDialog
          dossierId={deleteId}
          onClose={() => setDeleteId(null)}
          onDeleted={() => {
            discardDossierDraft(deleteId)
            setDeleteId(null)
            toast.success('Patientendossier gelöscht')
          }}
        />
      )}
    </>
  )
}

/** «Geburtsdatum · Dossier-ID» unterscheiden gleichnamige Personen. */
const DossierRow = memo(function DossierRow({
  dossier,
  todayIso,
  onOpen,
  onDelete
}: {
  dossier: DossierListItem
  todayIso: string
  onOpen: (dossierId: string) => void
  onDelete: (dossierId: string) => void
}): React.JSX.Element {
  return (
    <OverviewRow
      icon={BookUser}
      iconLabel="Patientendossier"
      title={dossierListName(dossier)}
      onOpen={() => onOpen(dossier.id)}
      facts={[
        dossier.birthDate ? formatSwissDate(dossier.birthDate) : null,
        dossier.publicId,
        entryCountLabel(dossier.entryCount)
      ]}
      time={
        <span className="shrink-0 text-xs tabular-nums text-text-tertiary">
          {dossier.lastEntryDay ? (
            lastEntryLabel(dossier.lastEntryDay, todayIso)
          ) : (
            <span aria-label="Kein Eintrag">—</span>
          )}
        </span>
      }
      actions={[
        { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => onDelete(dossier.id) }
      ]}
      data-anchor-id={dossier.id}
    />
  )
})
