import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, BookOpen, Link2, Plus, Trash2 } from 'lucide-react'
import { EntryTime } from '../components/entry/EntryCard'
import { ImportFailures } from '../components/literature/ImportFailures'
import { RemoveWorkDialog } from '../components/literature/RemoveWorkDialog'
import { WorkLinksPopover } from '../components/literature/WorkLinksPopover'
import { AddButton } from '../components/overview/AddButton'
import { FilterMenu, type FilterGroup } from '../components/overview/FilterMenu'
import { OverviewBar } from '../components/overview/OverviewBar'
import { OverviewPage } from '../components/overview/OverviewPage'
import { OverviewRow } from '../components/overview/OverviewRow'
import { RowPopover } from '../components/overview/RowPopover'
import {
  EmptyOverview,
  LoadError,
  Loading,
  NoMatches,
  ResultCount,
  SearchInTexts
} from '../components/overview/OverviewStates'
import { ProgressBar } from '../components/session/ProgressBar'
import { useNavigation } from '../navigation/navigation'
import { useWorkspaceActions } from '../contexts/workspaceActions'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { keepProgressOf, useWorkProgress } from '../hooks/useLiteratureProgress'
import { useOverviewReveal } from '../hooks/useOverviewReveal'
import { useStartOfToday } from '../hooks/useStartOfToday'
import { useToast } from '../hooks/useToast'
import { useAmbiguousDossierNames } from '../stores/dossierNames'
import { searchEntryKey, updateSearchEntry } from '../stores/searchSession'
import {
  clearedLiteratureView,
  clearNarrowing,
  literatureViewStore,
  resetLiteratureFilters,
  updateView,
  useOverviewStore,
  type LiteratureStand,
  type LiteratureView
} from '../stores/overviews'
import {
  isWorksNarrowed,
  matchesWork,
  prepareWorks,
  sortWorks,
  type PreparedOverviewWork
} from '../utils/overviewWorks'
import { queryWords } from '../utils/wordMatch'
import { dossierFilterOptions } from '../utils/dossierFilterOptions'
import { lastEntryLabel, pluralize } from '../utils/dossierFormat'
import { workStatus } from '../utils/literatureFormat'
import { shareById } from '../utils/shareById'
import { localTodayIso } from '../../../shared/utils/calendar-date'
import { LITERATURE_TITLE } from '../../../shared/literature-config'
import { PIPELINE_UI_STRINGS } from '../../../shared/constants/pipelineWording'
import type { DossierListItem } from '../../../shared/types/Dossier'
import type { LiteratureListItem } from '../../../shared/types/Literature'

const EMPTY: LiteratureListItem[] = []

const TABS: { value: LiteratureView['tab']; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'linked', label: 'Verknüpft' },
  { value: 'unlinked', label: 'Nicht verknüpft' }
]
const STANDS: { value: LiteratureStand; label: string }[] = [
  { value: 'done', label: 'Fertig' },
  { value: 'queued', label: 'Wartet' },
  { value: 'processing', label: 'In Verarbeitung' },
  { value: 'partial', label: 'Eingeschränkt lesbar' },
  { value: 'unreadable', label: 'Nicht lesbar' },
  { value: 'error', label: 'Fehler' }
]
const SORTS: { value: LiteratureView['sort']; label: string }[] = [
  { value: 'newest', label: 'Neuste zuerst' },
  { value: 'title', label: 'Titel' },
  { value: 'author', label: 'Autor:in' }
]

type WorkAction = { id: string; kind: 'link' | 'remove' }

/**
 * Übersicht der Fachliteratur (#278, Epic «Übersichten»): Werke nach Titel und
 * Autor:in finden, eingrenzen und sortieren. Dateien lassen sich auf die ganze
 * Seite ziehen.
 */
export default function LiteraturePage(): React.JSX.Element {
  const { navigate } = useNavigation()
  const { importLiterature, isImportingLiterature } = useWorkspaceActions()
  // Unveränderte Werke behalten ihre Identität, ihre Zeilen rendern nicht neu
  const [shared] = useState(() => ({ current: EMPTY }))
  const {
    data: works,
    loading,
    error,
    refresh
  } = useLiveQuery(
    async () => (shared.current = shareById(shared.current, await window.api.literature.list())),
    [
      (cb) => window.api.literature.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    EMPTY
  )
  const dossiers = useLiveQuery<DossierListItem[]>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    []
  )
  const ambiguous = useAmbiguousDossierNames()
  const startOfToday = useStartOfToday()
  const todayIso = useMemo(() => localTodayIso(new Date(startOfToday)), [startOfToday])

  useEffect(() => {
    keepProgressOf(new Set(works.filter((w) => w.processing.state === 'running').map((w) => w.id)))
  }, [works])

  const view = useOverviewStore(literatureViewStore)
  const prepared = useMemo(() => prepareWorks(works), [works])
  const sorted = useMemo(() => sortWorks(prepared, view.sort), [prepared, view.sort])
  const hidden = useOverviewReveal('literature', prepared, (work) =>
    matchesWork(work, view, queryWords(view.query))
  )
  // Tippen bleibt flüssig; ein geleertes Feld gilt sofort
  const deferredQuery = useDeferredValue(view.query)
  const query = view.query === '' ? '' : deferredQuery
  const applied = useMemo(
    () => (hidden ? clearedLiteratureView(view) : { ...view, query }),
    [hidden, view, query]
  )

  // Offene Aktion: das Werk bleibt stehen, auch wenn es nicht mehr passt
  const [menuId, setMenuId] = useState<string | null>(null)
  const [action, setAction] = useState<WorkAction | null>(null)
  const visible: PreparedOverviewWork[] = useMemo(() => {
    const words = queryWords(applied.query)
    return sorted.filter(
      (work) => work.id === menuId || work.id === action?.id || matchesWork(work, applied, words)
    )
  }, [sorted, applied, menuId, action])
  // Ist das Werk inzwischen weg, schliesst der Dialog mit ihm
  const removing =
    action?.kind === 'remove' ? works.find((work) => work.id === action.id) : undefined

  const openWork = useCallback(
    (workId: string) => navigate({ kind: 'literatureWork', workId }, { anchorId: workId }),
    [navigate]
  )
  const startAction = useCallback(
    (id: string, kind: WorkAction['kind']) => setAction({ id, kind }),
    []
  )
  const endAction = useCallback(
    (id: string) => setAction((current) => (current?.id === id ? null : current)),
    []
  )
  const changeMenu = useCallback(
    (id: string, open: boolean) =>
      setMenuId((current) => (open ? id : current === id ? null : current)),
    []
  )

  // Jede Dateiart wird angenommen: der Main-Prozess nennt pro Datei den Grund
  const dropFiles = (files: File[]): void => {
    const paths = files
      .map((file) => window.api.import.getPathForFile(file))
      .filter((path) => path.length > 0)
    if (paths.length > 0) void importLiterature(paths)
  }

  const total = works.length
  const failed = error != null && total === 0
  const narrowed = isWorksNarrowed(applied)
  const patch = (next: Partial<LiteratureView>): void => updateView(literatureViewStore, next)
  const term = applied.query.trim()

  const dossierOptions = useMemo(
    () => dossierFilterOptions(dossiers.data, ambiguous),
    [dossiers.data, ambiguous]
  )
  const groups: FilterGroup[] = [
    {
      id: 'dossiers',
      label: 'Patientendossier',
      multiple: true,
      options: dossierOptions,
      selected: view.dossiers,
      onChange: (next) => patch({ dossiers: next }),
      searchLabel: 'Patientendossier suchen',
      noMatch: 'Kein Patientendossier gefunden'
    },
    {
      id: 'stands',
      label: 'Stand',
      multiple: true,
      options: STANDS,
      selected: view.stands,
      onChange: (next) => patch({ stands: next as LiteratureStand[] })
    }
  ]

  const addAction = {
    label: isImportingLiterature ? 'Wird hinzugefügt …' : 'Werk hinzufügen',
    icon: Plus,
    disabled: isImportingLiterature,
    onSelect: () => void importLiterature()
  }

  // Der Begriff geht nur im Speicher an die Suche in der Bibliothek
  function searchInTexts(): void {
    updateSearchEntry(searchEntryKey({ kind: 'library' }), { query: term })
    navigate({ kind: 'literatureSearch' })
  }

  return (
    <>
      <OverviewPage
        title={LITERATURE_TITLE}
        total={loading || failed ? undefined : total}
        ready={!loading}
        drop={{ text: 'Dateien hier ablegen', onDrop: dropFiles }}
        bar={
          <OverviewBar
            controls={
              !loading && total > 0
                ? {
                    tabs: TABS,
                    tabsLabel: 'Verknüpfung',
                    tab: applied.tab,
                    onTab: (tab) => patch({ tab }),
                    query: hidden ? '' : view.query,
                    onQuery: (next) => patch({ query: next }),
                    searchLabel: 'Titel oder Autor:in filtern',
                    filter: (
                      <FilterMenu
                        groups={groups}
                        sort={{
                          value: view.sort,
                          options: SORTS,
                          onChange: (sort) => patch({ sort: sort as LiteratureView['sort'] })
                        }}
                        onReset={resetLiteratureFilters}
                      />
                    )
                  }
                : undefined
            }
            add={<AddButton label="Werk hinzufügen" actions={[addAction]} />}
          />
        }
      >
        <ImportFailures />

        {loading ? (
          <Loading />
        ) : failed ? (
          <LoadError
            title="Fachliteratur konnte nicht geladen werden"
            onRetry={() => void refresh()}
          />
        ) : total === 0 ? (
          <EmptyOverview
            icon={BookOpen}
            title="Noch keine Fachliteratur"
            text="Legen Sie Fachartikel und Fachbücher als PDF oder EPUB ab. Sie können sie hier lesen, durchsuchen und mit Patientendossiers verknüpfen."
            actions={[addAction]}
          />
        ) : (
          <>
            <ResultCount
              text={
                narrowed ? `${visible.length} von ${total} ${total === 1 ? 'Werk' : 'Werken'}` : ''
              }
            />
            <div className="flex flex-col">
              {visible.map(({ item }) => (
                <WorkRow
                  key={item.id}
                  work={item}
                  todayIso={todayIso}
                  linking={action?.kind === 'link' && action.id === item.id}
                  onOpen={openWork}
                  onAction={startAction}
                  onLinkClose={endAction}
                  onMenuChange={changeMenu}
                />
              ))}
            </div>
            {visible.length === 0 && (
              <NoMatches
                text={term ? `Kein Werk passt zu «${term}».` : 'Zu diesen Filtern passt nichts.'}
                onReset={() => clearNarrowing('literature')}
              />
            )}
            {term && (
              <SearchInTexts
                text={`«${term}» in den Texten der Bibliothek suchen`}
                onClick={searchInTexts}
              />
            )}
          </>
        )}
      </OverviewPage>

      {removing && <RemoveWorkDialog work={removing} onClose={() => setAction(null)} />}
    </>
  )
}

/** «in 2 Dossiers»; ohne Patientendossier zählen die Einträge. */
function linkFact(work: LiteratureListItem): string {
  if (work.dossierIds.length > 0) {
    return `in ${pluralize(work.dossierIds.length, 'Dossier', 'Dossiers')}`
  }
  if (work.entries.length > 0) {
    return `in ${pluralize(work.entries.length, 'Eintrag', 'Einträgen')}`
  }
  return 'Nicht verknüpft'
}

/**
 * Werk in der Übersicht; auch unfertige lassen sich öffnen. Liest den
 * Fortschritt selbst, damit ein Push nur diese Zeile neu rendert.
 */
const WorkRow = memo(function WorkRow({
  work,
  todayIso,
  linking,
  onOpen,
  onAction,
  onLinkClose,
  onMenuChange
}: {
  work: LiteratureListItem
  todayIso: string
  /** Die Auswahl der Verknüpfungen ist an dieser Zeile offen. */
  linking: boolean
  onOpen: (workId: string) => void
  onAction: (workId: string, action: WorkAction['kind']) => void
  onLinkClose: (workId: string) => void
  onMenuChange: (workId: string, open: boolean) => void
}): React.JSX.Element {
  const toast = useToast()
  const status = workStatus(work, useWorkProgress(work.id))
  const percent = status.value === undefined ? null : Math.round(status.value * 100)

  const retry = async (): Promise<void> => {
    try {
      await window.api.literature.retry(work.id)
    } catch (error) {
      console.error('[Fachliteratur] Erneuter Versuch fehlgeschlagen:', error)
      toast.error('Die Verarbeitung konnte nicht neu gestartet werden.')
    }
  }

  // Fertige Werke nennen nur, was noch aussteht
  const ready = status.tone === 'ok'
  const text = ready
    ? work.search === 'pending'
      ? 'Wird für die Suche aufbereitet'
      : null
    : status.text
  const color =
    status.tone === 'progress'
      ? 'text-primary'
      : status.tone === 'error'
        ? 'text-error-text'
        : undefined

  return (
    <OverviewRow
      icon={BookOpen}
      iconLabel={LITERATURE_TITLE}
      title={work.title}
      onOpen={() => onOpen(work.id)}
      facts={[
        [work.author, work.year].filter(Boolean).join(', ') || 'Ohne Autor:in und Jahr',
        work.format.toUpperCase(),
        linkFact(work)
      ]}
      stand={
        text && (
          <span className={color}>
            {status.tone === 'warning' && (
              <AlertTriangle
                className="mr-1 inline h-3.5 w-3.5 align-text-bottom text-warning"
                strokeWidth={1.75}
                aria-hidden
              />
            )}
            {text}
            {status.tone === 'error' && (
              <>
                {' '}
                <button
                  type="button"
                  className="relative text-primary hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={() => void retry()}
                >
                  {PIPELINE_UI_STRINGS.retryButton}
                </button>
              </>
            )}
          </span>
        )
      }
      details={
        percent !== null && (
          <div className="mt-1 max-w-[320px]">
            <ProgressBar label={status.text} percent={percent} />
          </div>
        )
      }
      time={
        <EntryTime
          createdAt={work.createdAt}
          text={lastEntryLabel(localTodayIso(new Date(work.createdAt)), todayIso)}
        />
      }
      actions={[
        { label: 'Verknüpfen', icon: Link2, onSelect: () => onAction(work.id, 'link') },
        {
          label: 'Entfernen',
          icon: Trash2,
          danger: true,
          onSelect: () => onAction(work.id, 'remove')
        }
      ]}
      popover={
        linking && (
          <RowPopover onClose={() => onLinkClose(work.id)}>
            {(close) => <WorkLinksPopover work={work} onClose={close} />}
          </RowPopover>
        )
      }
      onMenuOpenChange={(open) => onMenuChange(work.id, open)}
      data-anchor-id={work.id}
    />
  )
})
