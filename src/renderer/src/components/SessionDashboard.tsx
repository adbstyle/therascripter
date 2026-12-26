import { useCallback, useMemo, useState } from 'react'
import type { Session } from '../../../shared/types'
import { isAnyInPipeline } from '../hooks/useAnyInPipeline'
import type { SessionListItem } from '../../../shared/types/Dossier'
import { useSessions } from '../hooks/useSessions'
import { useStartOfToday } from '../hooks/useStartOfToday'
import { groupSessionsByTime, GROUP_ORDER } from '../utils/groupSessionsByTime'
import { SessionCard } from './SessionCard'
import { RecordingSessionCard, type LiveRecording } from './RecordingSessionCard'
import { DeleteSessionDialog } from './DeleteSessionDialog'
import { NoteCard } from './note/NoteCard'
import { useLiveQuery } from '../hooks/useLiveQuery'
import type { NoteListItem } from '../../../shared/types/Note'
import { useViewMode } from '../viewMode/useViewMode'
import { sessionTitleIn } from '../viewMode/sessionText'
import { useScrollRestoration } from '../navigation/useScrollRestoration'
import { useWorkspaceActions } from '../contexts/workspaceActions'

interface SessionDashboardProps {
  onOpenReview?: (sessionId: string) => void
  onOpenNote?: (noteId: string) => void
  /** Laufende Aufnahme — die Karte mit Status 'recording' wird zur Live-Steuerung */
  liveRecording?: LiveRecording | null
}

const ignoreNote = (): void => {}

/**
 * Sitzungsliste nach Zeitgruppen, die Notizen
 * nach ihrem Anlagedatum dazwischen (#265 AK 2). Scrollt nicht selbst: der einzige
 * Scroll-Container ist `PageScroll` der Shell, der die Position pro
 * Verlaufseintrag kennt. Nach dem Schliessen einer Sitzung stellt
 * useScrollRestoration die Stelle wieder her und hebt die Karte hervor.
 */
export default function SessionDashboard({
  onOpenReview,
  onOpenNote = ignoreNote,
  liveRecording
}: SessionDashboardProps): React.JSX.Element {
  const { sessions, loading: sessionsLoading, error, refresh, deleteSession } = useSessions()
  const notes = useLiveQuery<NoteListItem[]>(
    () => window.api.notes.list(),
    [
      (cb) => window.api.notes.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    []
  )
  // Erst mit beiden Listen: sonst blitzt der Leertext auf, und die
  // Scroll-Position träfe eine halbe Liste
  const loading = sessionsLoading || notes.loading
  const { importPdfs, isImporting } = useWorkspaceActions()
  // Rendert um Mitternacht neu: Zeitgruppen und memoisierte Karten ("Gestern")
  const today = useStartOfToday()
  // Nur die ID: der Dialog zeigt so immer den aktuellen Stand der Sitzung,
  // auch ihre Patientendossiers (#205 AK 23)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const deleteTarget: SessionListItem | null = deleteTargetId
    ? (sessions.find((s) => s.id === deleteTargetId) ?? null)
    : null
  const requestDelete = useCallback((session: Session) => setDeleteTargetId(session.id), [])
  const viewMode = useViewMode()
  const [isDragOver, setIsDragOver] = useState(false)

  useScrollRestoration(!loading)

  // Derive processing state from sessions list (avoids race with brief isProcessing=false between tasks)
  const isAnyProcessing = useMemo(() => isAnyInPipeline(sessions), [sessions])

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      setIsDragOver(false)

      if (isImporting) return

      const files = Array.from(e.dataTransfer.files)
      const pdfPaths = files
        .filter((f) => f.name.toLowerCase().endsWith('.pdf'))
        .map((f) => window.api.import.getPathForFile(f))
        .filter((p) => p.length > 0)

      if (pdfPaths.length === 0) return

      // Die Liste lädt über sessions:changed selbst nach
      await importPdfs(pdfPaths)
    },
    [importPdfs, isImporting]
  )

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false)
    }
  }, [])

  // Gleiches "Heute" wie die Karten, sonst widersprechen sich Gruppe und
  // Zeitstempel bis zur nächsten Tagesprüfung (≤ 60 s nach Mitternacht)
  const items: (SessionListItem | NoteListItem)[] = [...sessions, ...notes.data].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  )
  const grouped = groupSessionsByTime(items, new Date(today))

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    await deleteSession(deleteTarget.id)
    setDeleteTargetId(null)
  }

  const handleRetry = useCallback(
    async (sessionId: string): Promise<void> => {
      try {
        await window.api.tasks.retry(sessionId)
        refresh()
      } catch (err) {
        console.error('Retry failed:', err)
        refresh()
      }
    },
    [refresh]
  )

  if (loading) {
    return (
      <div
        className="flex flex-1 items-center justify-center"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <p className="text-sm text-text-tertiary">Laden...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div
        className="flex flex-1 items-center justify-center"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <p className="text-sm text-red-500">{error}</p>
      </div>
    )
  }

  if (items.length === 0 && !notes.error) {
    return (
      <div
        className={`flex flex-1 items-center justify-center transition-colors ${isDragOver ? 'bg-primary-light' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="text-center">
          {isDragOver ? (
            <>
              <p className="mb-1 text-lg font-medium text-primary">PDF hier ablegen</p>
              <p className="text-sm text-text-tertiary">
                Lassen Sie die Datei los, um sie zu importieren.
              </p>
            </>
          ) : (
            <>
              <p className="mb-1 text-lg font-medium text-text-secondary">
                Noch keine Transkriptionen oder Notizen
              </p>
              <p className="text-sm text-text-tertiary">
                Starten Sie eine Aufnahme, importieren Sie ein PDF-Dokument oder legen Sie eine
                Notiz an.
              </p>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <div
        className={`relative flex-1 rounded-lg transition-colors ${isDragOver ? 'bg-primary-light' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDragOver && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary-light/80">
            <p className="text-lg font-medium text-primary">PDF hier ablegen</p>
          </div>
        )}

        {notes.error != null && (
          <p role="alert" className="mb-2 text-sm text-text-secondary">
            Die Notizen konnten nicht geladen werden.
          </p>
        )}

        {GROUP_ORDER.map((group) => {
          const groupSessions = grouped.get(group)
          if (!groupSessions || groupSessions.length === 0) return null

          return (
            <div key={group} className="mb-6">
              {/* Deckend: z-20 liegt über den z-10-Elementen der Karten (Löschen-Knopf, Klickfläche),
                  die sonst als Randstreifen durch die Überschrift scheinen. Die Karten sind
                  nur `relative`, ohne eigenen Stapelkontext — z-10 gilt dort global. */}
              <h3 className="sticky top-0 z-20 bg-surface-0 pb-2 pt-2 text-xs font-semibold uppercase tracking-wide text-text-tertiary">
                {group}
              </h3>
              <div className="flex flex-col gap-2">
                {groupSessions.map((session) =>
                  session.type === 'note' ? (
                    <NoteCard
                      key={session.id}
                      note={session}
                      variant="list"
                      onOpen={onOpenNote}
                      today={today}
                    />
                  ) : session.status === 'recording' && liveRecording ? (
                    <RecordingSessionCard
                      key={session.id}
                      session={session}
                      live={liveRecording}
                      data-session-id={session.id}
                    />
                  ) : (
                    <SessionCard
                      key={session.id}
                      session={session}
                      data-session-id={session.id}
                      onDelete={requestDelete}
                      onRetry={session.status === 'error' ? handleRetry : undefined}
                      retryDisabled={isAnyProcessing}
                      today={today}
                      onClick={session.status === 'review' ? onOpenReview : undefined}
                    />
                  )
                )}
              </div>
            </div>
          )
        })}
      </div>

      {deleteTarget && (
        <DeleteSessionDialog
          session={deleteTarget}
          dossiers={deleteTarget.dossiers}
          displayTitle={sessionTitleIn(deleteTarget, viewMode)}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTargetId(null)}
        />
      )}
    </>
  )
}
