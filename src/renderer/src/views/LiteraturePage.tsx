import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { BookOpen, Plus, Search } from 'lucide-react'
import { PageBar } from '../components/shell/PageBar'
import { PageBody, PageContainer } from '../components/shell/PageContainer'
import { ImportFailures } from '../components/literature/ImportFailures'
import { WorkCard } from '../components/literature/WorkCard'
import { RemoveWorkDialog } from '../components/literature/RemoveWorkDialog'
import { useNavigation } from '../navigation/navigation'
import { useWorkspaceActions } from '../contexts/workspaceActions'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { keepProgressOf } from '../hooks/useLiteratureProgress'
import { useStartOfToday } from '../hooks/useStartOfToday'
import { shareById } from '../utils/shareById'
import { LITERATURE_TITLE } from '../../../shared/literature-config'
import type { LiteratureListItem } from '../../../shared/types/Literature'

const EMPTY: LiteratureListItem[] = []

/**
 * Übersicht der Fachliteratur (#278): alle Werke, das neuste zuerst, wie vom
 * Main-Prozess geliefert. Dateien lassen sich auf die ganze Seite ziehen.
 */
export default function LiteraturePage(): React.JSX.Element {
  const { navigate } = useNavigation()
  const { importLiterature, isImportingLiterature } = useWorkspaceActions()
  // Unveränderte Werke behalten ihre Identität, ihre Karten rendern nicht neu
  const shared = useRef(EMPTY)
  const {
    data: works,
    loading,
    error
  } = useLiveQuery(
    async () => (shared.current = shareById(shared.current, await window.api.literature.list())),
    [
      (cb) => window.api.literature.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    EMPTY
  )
  const today = useStartOfToday()
  const [isDragOver, setIsDragOver] = useState(false)
  const [removeId, setRemoveId] = useState<string | null>(null)
  // Ist das Werk inzwischen weg, schliesst der Dialog mit ihm
  const removing = works.find((work) => work.id === removeId)

  useEffect(() => {
    keepProgressOf(new Set(works.filter((w) => w.processing.state === 'running').map((w) => w.id)))
  }, [works])

  const openWork = useCallback(
    (workId: string, tab?: 'links') =>
      navigate({ kind: 'literatureWork', workId, tab }, { anchorId: workId }),
    [navigate]
  )

  // Jede Dateiart wird angenommen: der Main-Prozess nennt pro Datei den Grund
  const handleDrop = (event: DragEvent): void => {
    event.preventDefault()
    setIsDragOver(false)
    const paths = Array.from(event.dataTransfer.files)
      .map((file) => window.api.import.getPathForFile(file))
      .filter((path) => path.length > 0)
    if (paths.length > 0) void importLiterature(paths)
  }
  const handleDragOver = (event: DragEvent): void => {
    event.preventDefault()
    setIsDragOver(true)
  }
  const handleDragLeave = (event: DragEvent): void => {
    event.preventDefault()
    if (!event.currentTarget.contains(event.relatedTarget as Node)) setIsDragOver(false)
  }

  const hasWorks = works.length > 0

  return (
    <div
      data-testid="literature-drop"
      className={`relative flex min-h-0 flex-1 flex-col transition-colors ${isDragOver ? 'bg-primary-light' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && (
        <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary-light/80">
          <p className="text-center text-base font-semibold text-primary">Dateien hier ablegen</p>
        </div>
      )}
      <PageBar
        title={LITERATURE_TITLE}
        actions={
          <>
            {hasWorks && (
              <button
                type="button"
                onClick={() => navigate({ kind: 'literatureSearch' })}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface-0 px-3 text-sm text-text-primary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Search className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                Bibliothek durchsuchen
              </button>
            )}
            <AddWorkButton
              compact
              busy={isImportingLiterature}
              onClick={() => void importLiterature()}
            />
          </>
        }
      />
      <PageBody restoreWhen={!loading}>
        <PageContainer>
          <ImportFailures />

          {error != null && (
            <p role="alert" className="text-sm text-text-secondary">
              Die Fachliteratur konnte nicht geladen werden.
            </p>
          )}

          {!loading && error == null && !hasWorks && (
            <div className="flex max-w-[340px] flex-col items-start gap-2.5 rounded-xl border border-dashed border-border-strong p-6">
              <BookOpen className="h-7 w-7 text-text-secondary" strokeWidth={1.5} aria-hidden />
              <h2 className="text-base font-semibold leading-6 text-text-primary">
                Noch keine Fachliteratur
              </h2>
              <p className="text-sm leading-5 text-text-secondary">
                Legen Sie Fachartikel und Fachbücher als PDF oder EPUB ab. Sie können sie hier
                lesen, durchsuchen und mit Patientendossiers verknüpfen.
              </p>
              <AddWorkButton busy={isImportingLiterature} onClick={() => void importLiterature()} />
            </div>
          )}

          {hasWorks && (
            <ul aria-label="Werke" className="flex flex-col gap-2">
              {works.map((work) => (
                <li key={work.id}>
                  <WorkCard work={work} today={today} onOpen={openWork} onRemove={setRemoveId} />
                </li>
              ))}
            </ul>
          )}
        </PageContainer>
      </PageBody>
      {removing && <RemoveWorkDialog work={removing} onClose={() => setRemoveId(null)} />}
    </div>
  )
}

function AddWorkButton({
  compact = false,
  busy,
  onClick
}: {
  /** In der Seitenzeile 32 px hoch. */
  compact?: boolean
  busy: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy}
      className={`flex items-center gap-1.5 rounded-lg bg-primary-solid px-3.5 ${compact ? 'h-8' : 'py-2'} text-sm font-semibold text-white transition-colors hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60`}
    >
      <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
      {busy ? 'Wird hinzugefügt …' : 'Werk hinzufügen'}
    </button>
  )
}
