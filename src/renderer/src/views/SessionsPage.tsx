import { useCallback, useMemo } from 'react'
import { FileText, NotebookPen } from 'lucide-react'
import SessionDashboard from '../components/SessionDashboard'
import { ConsentBanner } from '../components/ConsentBanner'
import { HeaderIconButton, RecordIconButton } from '../components/review/ItemHeader'
import { PageBar } from '../components/shell/PageBar'
import { PageBody, PageContainer } from '../components/shell/PageContainer'
import { useNavigation } from '../navigation/navigation'
import { useRecordingState } from '../contexts/recording'
import { useWorkspaceActions } from '../contexts/workspaceActions'

/** Sitzungsliste «Einträge» — Startseite der App. */
export default function SessionsPage(): React.JSX.Element {
  const { navigate } = useNavigation()
  const { isRecording, duration, level, stopRecording, consentDismissed, dismissConsent } =
    useRecordingState()
  const { startRecording, importPdfs, createNote, isImporting } = useWorkspaceActions()

  // Die Herkunftskarte merkt sich der Verlaufseintrag dieser Seite: nach dem
  // Schliessen der Sitzung wird sie wieder sichtbar und hervorgehoben.
  const openSession = useCallback(
    (sessionId: string) => navigate({ kind: 'session', sessionId }, { anchorId: sessionId }),
    [navigate]
  )

  const openNote = useCallback(
    (noteId: string) => navigate({ kind: 'note', noteId }, { anchorId: noteId }),
    [navigate]
  )

  const liveRecording = useMemo(
    () => (isRecording ? { duration, level, onStop: stopRecording } : null),
    [isRecording, duration, level, stopRecording]
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBar
        title="Einträge"
        actions={
          <>
            <HeaderIconButton
              label="Neue Notiz"
              icon={NotebookPen}
              onClick={() => void createNote()}
            />
            <HeaderIconButton
              label="PDF importieren"
              icon={FileText}
              onClick={() => void importPdfs()}
              disabled={isImporting}
            />
            {!isRecording && <RecordIconButton onClick={() => void startRecording()} />}
          </>
        }
      />
      <PageBody>
        <PageContainer>
          {isRecording && !consentDismissed && <ConsentBanner onDismiss={dismissConsent} />}
          <SessionDashboard
            onOpenReview={openSession}
            onOpenNote={openNote}
            liveRecording={liveRecording}
          />
        </PageContainer>
      </PageBody>
    </div>
  )
}
