import type { NotePseudonymizeState } from '../../../../shared/types/Note'

interface Props {
  state: NotePseudonymizeState
  /** Seit dem letzten Lauf geändert, und die Notiz hat Platzhalter. */
  outdated: boolean
  /** Das Ergebnis des letzten Laufs beschreibt die Notiz noch. */
  current: boolean
  onCancel: () => void
  onRetry: () => void
}

const LINK =
  'text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

function doneText({ count = 0, added = 0 }: NotePseudonymizeState): string {
  if (count === 0) return 'Keine Namen oder Angaben gefunden. Bitte prüfen Sie den Text selbst.'
  if (added === 0) return 'Keine neuen Stellen gefunden. Bitte prüfen Sie den Text selbst.'
  return added === 1 ? '1 Stelle pseudonymisiert.' : `${added} Stellen pseudonymisiert.`
}

/** Fortschritt, Ergebnis und Fehler eines Laufs; nie Text der Notiz. */
export function NotePseudonymizationStatus({
  state,
  outdated,
  current,
  onCancel,
  onRetry
}: Props): React.JSX.Element {
  const busy = state.state === 'waiting' || state.state === 'running'
  let message = ''
  if (state.state === 'waiting') {
    message =
      state.waitingFor === 'recording'
        ? 'Wartet auf das Ende der Aufnahme …'
        : 'Wartet auf die laufende Verarbeitung …'
  } else if (state.state === 'running') {
    // In Zehnerschritten, damit die Ansage nicht jede Meldung vorliest
    message = `Wird pseudonymisiert … ${Math.floor(state.progress * 10) * 10} %`
  } else if (state.state === 'done' && state.textChanged) {
    message =
      'Der Text wurde währenddessen geändert. Pseudonymisieren Sie erneut, um alles zu prüfen.'
  } else if (outdated) {
    message = 'Seit der letzten Pseudonymisierung geändert.'
  } else if (state.state === 'done' && current) {
    message = doneText(state)
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        <p role="status" aria-label="Pseudonymisierung" className="text-sm text-text-secondary">
          {message}
        </p>
        {busy && (
          <button type="button" onClick={onCancel} className={LINK}>
            Abbrechen
          </button>
        )}
      </div>
      {state.state === 'failed' && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-error-text">
            Die Notiz konnte nicht pseudonymisiert werden. Ihr Text ist unverändert.
            {state.reason === 'tool-blocked' && ' Folgen Sie dem Hinweis oben in der App.'}
          </p>
          <button type="button" onClick={onRetry} className={LINK}>
            Erneut versuchen
          </button>
        </div>
      )}
    </>
  )
}
