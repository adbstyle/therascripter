import { useCallback, useDeferredValue, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Files, FileText, Mic, NotebookPen } from 'lucide-react'
import { ConsentBanner } from '../components/ConsentBanner'
import { DeleteSessionDialog } from '../components/DeleteSessionDialog'
import { RecordingSessionCard } from '../components/RecordingSessionCard'
import { DeleteNoteDialog } from '../components/note/DeleteNoteDialog'
import { DocumentDateDialog } from '../components/session/DocumentDateDialog'
import { NoteRow, SessionRow, type EntryAction } from '../components/entry/EntryRows'
import { AddButton, type AddAction } from '../components/overview/AddButton'
import { FilterMenu, type FilterGroup } from '../components/overview/FilterMenu'
import { OverviewBar } from '../components/overview/OverviewBar'
import { OverviewPage } from '../components/overview/OverviewPage'
import {
  EmptyOverview,
  LoadError,
  Loading,
  NoMatches,
  ResultCount,
  SearchInTexts
} from '../components/overview/OverviewStates'
import { useNavigation } from '../navigation/navigation'
import { useRecordingState } from '../contexts/recording'
import { useWorkspaceActions } from '../contexts/workspaceActions'
import { useSessions } from '../hooks/useSessions'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useStartOfToday } from '../hooks/useStartOfToday'
import { useOverviewReveal } from '../hooks/useOverviewReveal'
import { isAnyInPipeline } from '../hooks/useAnyInPipeline'
import { useAmbiguousDossierNames } from '../stores/dossierNames'
import { openSearchModalWith } from '../stores/searchSession'
import {
  clearedEntriesView,
  clearNarrowing,
  entriesViewStore,
  resetEntriesFilters,
  updateView,
  useOverviewStore,
  type EntriesView,
  type EntryKindTab,
  type EntryPeriod,
  type EntrySort,
  type EntryStand
} from '../stores/overviews'
import {
  isEntriesNarrowed,
  matchesEntry,
  prepareEntries,
  sectionEntries,
  sortEntries,
  type PreparedEntry
} from '../utils/overviewEntries'
import { queryWords } from '../utils/wordMatch'
import { dossierFilterOptions } from '../utils/dossierFilterOptions'
import { shareById } from '../utils/shareById'
import { useViewMode } from '../viewMode/useViewMode'
import type { DossierListItem } from '../../../shared/types/Dossier'
import type { NoteListItem } from '../../../shared/types/Note'

const TABS: { value: EntryKindTab; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'audio', label: 'Aufnahmen' },
  { value: 'pdf', label: 'Dokumente' },
  { value: 'note', label: 'Notizen' }
]
const PERIODS: { value: EntryPeriod; label: string }[] = [
  { value: 'today', label: 'Heute' },
  { value: 'week', label: 'Letzte 7 Tage' },
  { value: 'month', label: 'Letzte 30 Tage' }
]
const STANDS: { value: EntryStand; label: string }[] = [
  { value: 'done', label: 'Fertig' },
  { value: 'queued', label: 'Wartet' },
  { value: 'processing', label: 'In Verarbeitung' },
  { value: 'error', label: 'Fehler' }
]
const SORTS: { value: EntrySort; label: string }[] = [
  { value: 'newest', label: 'Neuste zuerst' },
  { value: 'oldest', label: 'Älteste zuerst' },
  { value: 'title', label: 'Titel' }
]

const EMPTY_NOTES: NoteListItem[] = []

/**
 * «Einträge», die Startseite der App (Epic «Übersichten»): Aufnahmen,
 * PDF-Dokumente und Notizen durchsuchen, eingrenzen und sortieren. Eingrenzung
 * und Sortierung liegen im Speicher (`stores/overviews`).
 */
export default function SessionsPage(): React.JSX.Element {
  const { navigate } = useNavigation()
  const { isRecording, duration, level, stopRecording, consentDismissed, dismissConsent } =
    useRecordingState()
  const { startRecording, importPdfs, createNote, isImporting } = useWorkspaceActions()

  const { sessions, loading: sessionsLoading, error, refresh, deleteSession } = useSessions()
  const [sharedNotes] = useState(() => ({ current: EMPTY_NOTES }))
  const notes = useLiveQuery<NoteListItem[]>(
    async () =>
      (sharedNotes.current = shareById(sharedNotes.current, await window.api.notes.list())),
    [
      (cb) => window.api.notes.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    EMPTY_NOTES
  )
  const dossiers = useLiveQuery<DossierListItem[]>(
    () => window.api.dossiers.list(),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    []
  )
  // Erst mit beiden Listen: sonst blitzt der Leertext auf, und die
  // Scroll-Position träfe eine halbe Liste
  const loading = sessionsLoading || notes.loading
  // Rendert um Mitternacht neu: Zeitgruppen, Zeiträume und «Gestern»
  const today = useStartOfToday()
  const mode = useViewMode()
  const ambiguous = useAmbiguousDossierNames()

  const prepared = useMemo(
    () => prepareEntries([...sessions, ...notes.data], mode),
    [sessions, notes.data, mode]
  )

  const view = useOverviewStore(entriesViewStore)
  const sorted = useMemo(() => sortEntries(prepared, view.sort), [prepared, view.sort])

  // «Gerade erfasst» bzw. von aussen angezeigt. Eine laufende Aufnahme ist
  // immer sichtbar; entschieden wird nach dem Stopp
  const hidden = useOverviewReveal(
    'entries',
    prepared,
    (entry) => matchesEntry(entry, view, queryWords(view.query), today),
    (entry) => entry.recording
  )

  // Tippen bleibt flüssig; ein geleertes Feld gilt sofort
  const deferredQuery = useDeferredValue(view.query)
  const query = view.query === '' ? '' : deferredQuery
  const applied: EntriesView = useMemo(
    () => (hidden ? clearedEntriesView(view) : { ...view, query }),
    [hidden, view, query]
  )

  // Offene Aktion: der Eintrag bleibt stehen, auch wenn er nicht mehr passt
  const [menuId, setMenuId] = useState<string | null>(null)
  const [action, setAction] = useState<{ id: string; kind: EntryAction } | null>(null)

  const liveSession = isRecording
    ? sessions.find((session) => session.status === 'recording')
    : undefined

  const visible = useMemo(() => {
    const words = queryWords(applied.query)
    return sorted.filter(
      (entry) =>
        entry.recording ||
        entry.id === menuId ||
        entry.id === action?.id ||
        matchesEntry(entry, applied, words, today)
    )
  }, [sorted, applied, today, menuId, action])
  const sections = useMemo(
    () =>
      sectionEntries(
        visible.filter((entry) => entry.id !== liveSession?.id),
        applied.sort,
        today
      ),
    [visible, liveSession?.id, applied.sort, today]
  )

  // Die Herkunftszeile merkt sich der Verlaufseintrag dieser Seite: nach dem
  // Schliessen wird sie wieder sichtbar und hervorgehoben
  const openSession = useCallback(
    (sessionId: string) => navigate({ kind: 'session', sessionId }, { anchorId: sessionId }),
    [navigate]
  )
  const openNote = useCallback(
    (noteId: string) => navigate({ kind: 'note', noteId }, { anchorId: noteId }),
    [navigate]
  )
  const startAction = useCallback((id: string, kind: EntryAction) => setAction({ id, kind }), [])
  const endAction = useCallback(
    (id: string) => setAction((current) => (current?.id === id ? null : current)),
    []
  )
  const changeMenu = useCallback(
    (id: string, open: boolean) =>
      setMenuId((current) => (open ? id : current === id ? null : current)),
    []
  )
  const retry = useCallback(
    async (sessionId: string): Promise<void> => {
      try {
        await window.api.tasks.retry(sessionId)
      } catch (err) {
        console.error('Retry failed:', err)
      }
      void refresh()
    },
    [refresh]
  )
  const isAnyProcessing = useMemo(() => isAnyInPipeline(sessions), [sessions])

  const total = prepared.length
  // Ein gescheitertes Nachladen ersetzt keine geladene Liste
  const failed = error != null && total === 0
  const hasEntries = !loading && total > 0
  const narrowed = isEntriesNarrowed(applied)

  const patch = (next: Partial<EntriesView>): void => updateView(entriesViewStore, next)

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
      id: 'period',
      label: 'Zeitraum',
      multiple: false,
      options: PERIODS,
      selected: view.period ? [view.period] : [],
      onChange: ([next]) => patch({ period: (next as EntryPeriod | undefined) ?? null })
    },
    {
      id: 'stands',
      label: 'Stand',
      multiple: true,
      options: STANDS,
      selected: view.stands,
      onChange: (next) => patch({ stands: next as EntryStand[] })
    }
  ]

  const createActions: AddAction[] = [
    ...(isRecording
      ? []
      : [
          {
            label: 'Aufnahme starten',
            icon: Mic,
            iconClassName: 'text-recording',
            onSelect: () => void startRecording()
          }
        ]),
    {
      label: 'PDF importieren',
      icon: FileText,
      disabled: isImporting,
      onSelect: () => void importPdfs()
    },
    { label: 'Neue Notiz', icon: NotebookPen, onSelect: () => void createNote() }
  ]

  const dropPdfs = (files: File[]): void => {
    if (isImporting) return
    const paths = files
      .filter((file) => file.name.toLowerCase().endsWith('.pdf'))
      .map((file) => window.api.import.getPathForFile(file))
      .filter((path) => path.length > 0)
    // Die Liste lädt über sessions:changed selbst nach
    if (paths.length > 0) void importPdfs(paths)
  }

  function renderRow(entry: PreparedEntry): React.JSX.Element {
    const assigning = action?.id === entry.id && action.kind === 'assign'
    const common = {
      title: entry.title,
      today,
      ambiguous,
      assigning,
      onAction: startAction,
      onAssignClose: endAction,
      onMenuChange: changeMenu
    }
    return entry.item.type === 'note' ? (
      <NoteRow key={entry.id} note={entry.item} onOpen={openNote} {...common} />
    ) : (
      <SessionRow
        key={entry.id}
        session={entry.item}
        onOpen={openSession}
        onRetry={retry}
        retryDisabled={entry.item.status === 'error' && isAnyProcessing}
        {...common}
      />
    )
  }

  // Nur die ID gemerkt: die Dialoge zeigen immer den aktuellen Stand
  const target = action ? prepared.find((entry) => entry.id === action.id) : undefined
  const closeDialog = (): void => setAction(null)

  return (
    <>
      <OverviewPage
        title="Einträge"
        total={loading || failed ? undefined : total}
        ready={!loading}
        drop={{ text: 'PDF hier ablegen', onDrop: dropPdfs }}
        bar={
          <OverviewBar
            controls={
              hasEntries
                ? {
                    tabs: TABS,
                    tabsLabel: 'Art',
                    tab: applied.kind,
                    onTab: (kind) => patch({ kind }),
                    query: hidden ? '' : view.query,
                    onQuery: (next) => patch({ query: next }),
                    searchLabel: 'Einträge filtern',
                    filter: (
                      <FilterMenu
                        groups={groups}
                        sort={{
                          value: view.sort,
                          options: SORTS,
                          onChange: (sort) => patch({ sort: sort as EntrySort })
                        }}
                        onReset={resetEntriesFilters}
                      />
                    )
                  }
                : undefined
            }
            add={<AddButton label="Neu erfassen" actions={createActions} />}
          />
        }
      >
        {isRecording && !consentDismissed && (
          <div className="pb-2">
            <ConsentBanner onDismiss={dismissConsent} />
          </div>
        )}
        {liveSession && (
          <div className="pb-2">
            <RecordingSessionCard
              session={liveSession}
              live={{ duration, level, onStop: stopRecording }}
              data-session-id={liveSession.id}
            />
          </div>
        )}

        {loading ? (
          <Loading />
        ) : failed ? (
          <LoadError
            title="Einträge konnten nicht geladen werden"
            onRetry={() => {
              void refresh()
              void notes.refresh()
            }}
          />
        ) : (
          <>
            {error != null && sessions.length === 0 && (
              <p role="alert" className="pb-2 text-sm text-text-secondary">
                Die Aufnahmen und Dokumente konnten nicht geladen werden.{' '}
                <button
                  type="button"
                  className="titlebar-no-drag text-primary hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={() => void refresh()}
                >
                  Erneut laden
                </button>
              </p>
            )}
            {notes.error != null && (
              <p role="alert" className="pb-2 text-sm text-text-secondary">
                Die Notizen konnten nicht geladen werden.{' '}
                <button
                  type="button"
                  className="titlebar-no-drag text-primary hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  onClick={() => void notes.refresh()}
                >
                  Erneut laden
                </button>
              </p>
            )}
            <ResultCount
              text={
                narrowed && total > 0
                  ? `${visible.length} von ${total} ${total === 1 ? 'Eintrag' : 'Einträgen'}`
                  : ''
              }
            />
            {sections.length > 0 && (
              // Eine flache Liste: beim Wechsel des Abschnitts bleiben die Zeilen bestehen
              <div className="flex flex-col">
                {sections.flatMap(({ group, entries }) => [
                  group && (
                    <h2
                      key={group}
                      className="pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-text-tertiary"
                    >
                      {group}
                    </h2>
                  ),
                  ...entries.map(renderRow)
                ])}
              </div>
            )}
            {total === 0 && !notes.error && !isRecording && (
              <EmptyOverview
                icon={Files}
                title="Noch keine Einträge"
                text="Starten Sie eine Aufnahme, importieren Sie ein PDF-Dokument oder legen Sie eine Notiz an."
                actions={createActions}
              />
            )}
            {narrowed && total > 0 && visible.length === 0 && (
              <NoMatches
                text={
                  applied.query.trim()
                    ? `Kein Eintrag passt zu «${applied.query.trim()}».`
                    : 'Zu diesen Filtern passt nichts.'
                }
                onReset={() => clearNarrowing('entries')}
              />
            )}
            {total > 0 && applied.query.trim() && (
              <SearchInTexts
                text={`«${applied.query.trim()}» in allen Texten suchen`}
                onClick={() => openSearchModalWith(applied.query.trim())}
              />
            )}
          </>
        )}
      </OverviewPage>

      {action?.kind === 'delete' && target && target.item.type !== 'note' && (
        <DeleteSessionDialog
          session={target.item}
          dossiers={target.item.dossiers}
          displayTitle={target.title}
          onConfirm={() => void deleteSession(target.id).then(closeDialog)}
          onCancel={closeDialog}
        />
      )}
      {action?.kind === 'delete' && target && target.item.type === 'note' && (
        <DeleteNoteDialog
          noteId={target.id}
          dossiers={target.item.dossiers}
          onClose={closeDialog}
        />
      )}
      {action?.kind === 'date' &&
        target &&
        target.item.type !== 'note' &&
        createPortal(
          <DocumentDateDialog
            session={target.item}
            sessionLabel={target.title}
            onClose={closeDialog}
          />,
          document.body
        )}
    </>
  )
}
