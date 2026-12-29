import { memo } from 'react'
import { CalendarDays, FileText, FolderPlus, Info, Mic, NotebookPen, Trash2 } from 'lucide-react'
import { OverviewRow, type RowAction } from '../overview/OverviewRow'
import { RowPopover } from '../overview/RowPopover'
import { AssignDossiersPopover } from '../dossier/AssignDossiersPopover'
import { EntryTime } from './EntryCard'
import { useSessionStatus } from '../session/useSessionStatus'
import { ProgressBar } from '../session/ProgressBar'
import { PIPELINE_UI_STRINGS } from '../../../../shared/constants/pipelineWording'
import { documentDateInfo, formatCardTimestamp } from '../../utils/sessionDates'
import { dossierLabel } from '../../utils/dossierFormat'
import { wordFacts } from '../../utils/wordFacts'
import type { DossierRef, SessionListItem } from '../../../../shared/types/Dossier'
import type { NoteListItem } from '../../../../shared/types/Note'

/** Aktion, die eine Zeile an der Seite anstösst. */
export type EntryAction = 'assign' | 'date' | 'delete'

interface RowProps {
  /** Titel in der gewählten Ansicht. */
  title: string
  /** Beginn des aktuellen Tags (ms) — wechselt um Mitternacht («Gestern»). */
  today: number
  ambiguous: ReadonlySet<string>
  /** Die Auswahl der Patientendossiers ist an dieser Zeile offen. */
  assigning: boolean
  onOpen: (id: string) => void
  onAction: (id: string, action: EntryAction) => void
  onAssignClose: (id: string) => void
  onMenuChange: (id: string, open: boolean) => void
}

function dossierFacts(dossiers: DossierRef[], ambiguous: ReadonlySet<string>): string[] {
  return dossiers.map((d) => dossierLabel(d, ambiguous))
}

function assignAction(id: string, onAction: RowProps['onAction']): RowAction {
  return {
    label: 'Dossier zuordnen',
    icon: FolderPlus,
    onSelect: () => onAction(id, 'assign')
  }
}

function assignPopover(
  kind: 'session' | 'note',
  id: string,
  title: string,
  assigned: DossierRef[],
  onAssignClose: RowProps['onAssignClose']
): React.JSX.Element {
  return (
    <RowPopover onClose={() => onAssignClose(id)}>
      {(close) => (
        <AssignDossiersPopover
          kind={kind}
          sessionId={id}
          sessionLabel={title}
          assigned={assigned}
          onClose={close}
        />
      )}
    </RowPopover>
  )
}

interface SessionRowProps extends RowProps {
  session: SessionListItem
  onRetry: (id: string) => void
  retryDisabled: boolean
}

/**
 * Aufnahme bzw. PDF-Dokument in «Einträge». EIN Komponentenbaum für alle
 * Stände: beim Fertigwerden bleiben offenes Menü, Auswahl und Fokus erhalten.
 * Für Fertiges abonniert `useSessionStatus` nichts.
 */
export const SessionRow = memo(function SessionRow({
  session,
  title,
  today,
  ambiguous,
  assigning,
  onOpen,
  onAction,
  onAssignClose,
  onMenuChange,
  onRetry,
  retryDisabled
}: SessionRowProps): React.JSX.Element {
  const isPdf = session.type === 'pdf'
  const finished = session.status === 'review'
  const emptySpeech = finished && session.wordCount === 0
  const status = useSessionStatus(session)

  const stand = !finished && (
    <span className={status.color} aria-live={session.status === 'queued' ? 'polite' : undefined}>
      {status.errorMessage ? `${status.label}: ${status.errorMessage}` : status.label}
      {status.canRetry && (
        <>
          {' '}
          <button
            type="button"
            className="relative text-primary hover:text-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:text-text-secondary"
            onClick={() => onRetry(session.id)}
            disabled={retryDisabled}
            title={retryDisabled ? 'Ein anderer Eintrag wird gerade verarbeitet' : undefined}
          >
            {PIPELINE_UI_STRINGS.retryButton}
          </button>
        </>
      )}
    </span>
  )

  const details = !finished && (
    <>
      {status.retryHint && <p className="text-xs text-text-tertiary">{status.retryHint}</p>}
      {status.exhausted && (
        <p className="text-xs text-text-tertiary" role="alert">
          {PIPELINE_UI_STRINGS.retryExhausted}
        </p>
      )}
      {status.progress && (
        <div className="mt-1 max-w-[320px]">
          <ProgressBar {...status.progress} />
        </div>
      )}
    </>
  )

  const facts = dossierFacts(session.dossiers, ambiguous)
  if (isPdf) {
    const date = documentDateInfo(session)
    facts.push(`Dokumentdatum ${date.date}${date.isSet ? '' : ' (Importdatum)'}`)
  }
  if (finished && !emptySpeech && session.wordCount != null) {
    facts.push(...wordFacts(session.wordCount, session.anonymizationCount ?? 0))
  }
  const works = session.literature?.length ?? 0
  if (works > 0) facts.push(works === 1 ? '1 Werk' : `${works} Werke`)

  const actions = [assignAction(session.id, onAction)]
  if (isPdf) {
    actions.push({
      label: 'Dokumentdatum ändern',
      icon: CalendarDays,
      onSelect: () => onAction(session.id, 'date')
    })
  }
  // Kein Löschen einer laufenden Aufnahme
  if (session.status !== 'recording') {
    actions.push({
      label: 'Löschen',
      icon: Trash2,
      danger: true,
      onSelect: () => onAction(session.id, 'delete')
    })
  }

  return (
    <OverviewRow
      icon={isPdf ? FileText : Mic}
      iconLabel={isPdf ? 'PDF-Dokument' : 'Sprachaufnahme'}
      title={title}
      onOpen={finished ? () => onOpen(session.id) : undefined}
      facts={facts}
      stand={stand}
      details={
        emptySpeech ? (
          <div className="text-xs text-text-tertiary">
            <p className="flex items-center gap-1 text-text-secondary">
              <Info className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
              {PIPELINE_UI_STRINGS.emptySpeechHeadline}
            </p>
            <p role="alert">{PIPELINE_UI_STRINGS.emptySpeechBody}</p>
          </div>
        ) : (
          details
        )
      }
      time={
        <EntryTime
          createdAt={session.createdAt}
          text={formatCardTimestamp(session.createdAt, today)}
        />
      }
      actions={actions}
      popover={
        assigning && assignPopover('session', session.id, title, session.dossiers, onAssignClose)
      }
      onMenuOpenChange={(open) => onMenuChange(session.id, open)}
      data-session-id={session.id}
    />
  )
})

/** Notiz in «Einträge»; sie gilt immer als fertig. */
export const NoteRow = memo(function NoteRow({
  note,
  title,
  today,
  ambiguous,
  assigning,
  onOpen,
  onAction,
  onAssignClose,
  onMenuChange
}: RowProps & { note: NoteListItem }): React.JSX.Element {
  return (
    <OverviewRow
      icon={NotebookPen}
      iconLabel="Notiz"
      title={title}
      onOpen={() => onOpen(note.id)}
      facts={[
        ...dossierFacts(note.dossiers, ambiguous),
        ...wordFacts(note.wordCount, note.anonymizationCount)
      ]}
      time={
        <EntryTime createdAt={note.createdAt} text={formatCardTimestamp(note.createdAt, today)} />
      }
      actions={[
        assignAction(note.id, onAction),
        {
          label: 'Löschen',
          icon: Trash2,
          danger: true,
          onSelect: () => onAction(note.id, 'delete')
        }
      ]}
      popover={assigning && assignPopover('note', note.id, title, note.dossiers, onAssignClose)}
      onMenuOpenChange={(open) => onMenuChange(note.id, open)}
      data-anchor-id={note.id}
    />
  )
})
