import { AlertCircle, CheckCircle2, Download, Loader2 } from 'lucide-react'
import Toggle from '../Toggle'
import { Notice, SettingsRow } from './SettingsUi'
import { settingsButton, settingsButtonPrimary } from './settingsStyles'
import { useAppUpdate } from '../../hooks/useAppUpdate'
import { updateTitle } from '../../../../shared/utils/updateTitle'
import { formatBytes } from '../../utils/formatBytes'
import type { AppUpdateState } from '../../../../shared/types/AppUpdate'

/**
 * Einstellungen → Updates (Issues #164, #165, #167): Schalter «Automatische
 * Updates» und Stand des Updates. App und Modelle sind ein Vorgang; vor
 * jedem selbst gestarteten Download stehen alle Teile, die gesamte Grösse
 * und der nötige Speicherplatz da (AK 3, NFR 1).
 */
export default function UpdateSettings(): React.JSX.Element {
  const {
    state,
    checking,
    check,
    download,
    cancelDownload,
    install,
    setAutoUpdate,
    openInstallGuide
  } = useAppUpdate()

  if (!state) {
    return <div className="text-sm text-text-tertiary">Wird geladen…</div>
  }

  const title = updateTitle(state)
  const size = state.sizeBytes ? formatBytes(state.sizeBytes) : null
  const current = `Therascript ${state.currentVersion}`
  const checkButton = (
    <button
      type="button"
      className={settingsButton}
      onClick={() => void check()}
      disabled={checking}
    >
      {checking ? 'Prüfe…' : 'Nach Updates suchen'}
    </button>
  )

  return (
    <div className="flex flex-col">
      {/* ── Automatische Updates (#165) ── */}
      <SettingsRow
        label="Automatische Updates"
        description={
          state.autoUpdate &&
          'Neue Versionen und neue Fassungen der Sprachmodelle werden im Hintergrund geladen und installiert, wenn Sie 10 Minuten nicht am Mac arbeiten oder Therascript beenden — nie während einer Aufnahme oder Verarbeitung.'
        }
      >
        <Toggle checked={state.autoUpdate} onChange={setAutoUpdate} label="Automatische Updates" />
      </SettingsRow>
      {!state.autoUpdate && (
        <Notice tone="warn" className="mt-3">
          Updates werden nur angezeigt. Fehlerbehebungen und verbesserte Modelle kommen erst an,
          wenn Sie sie hier selbst herunterladen und installieren. Ein Update lässt sich
          verschieben, aber nicht überspringen.
        </Notice>
      )}

      {/* ── Stand (#164, #167) ── */}
      {state.phase === 'idle' && (
        <SettingsRow label={current} description={<IdleStatus state={state} />}>
          {checkButton}
        </SettingsRow>
      )}

      {state.phase === 'unsupported' && <SettingsRow label={current}>{checkButton}</SettingsRow>}

      {state.phase === 'available' && (
        <>
          <SettingsRow label={`${title} ist verfügbar.`}>{checkButton}</SettingsRow>
          <div className="mt-3 space-y-3">
            <UpdateParts state={state} />
            {state.diskNeedBytes !== null && (
              <p className="text-xs text-text-secondary">
                Zum Herunterladen und Bereitstellen braucht es ca.{' '}
                {formatBytes(state.diskNeedBytes)} freien Speicherplatz.
              </p>
            )}
            <button type="button" className={settingsButtonPrimary} onClick={download}>
              <Download className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              {title} herunterladen{size ? ` (${size})` : ''}
            </button>
          </div>
        </>
      )}

      {state.phase === 'downloading' &&
        (state.manualDownload ? (
          <div className="space-y-2 border-b border-border py-3.5">
            <div className="flex items-center justify-between text-sm text-text-secondary">
              <span>
                {title} wird geladen{size ? ` (${size})` : ''}…
              </span>
              <span>{state.progress ?? 0} %</span>
            </div>
            <div
              className="h-1 overflow-hidden rounded-full bg-surface-2"
              role="progressbar"
              aria-valuenow={state.progress ?? 0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Download-Fortschritt"
            >
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${state.progress ?? 0}%` }}
              />
            </div>
            <button type="button" className={settingsButton} onClick={cancelDownload}>
              Abbrechen
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3 border-b border-border py-3.5">
            <Loader2
              className="h-4 w-4 animate-spin text-primary"
              strokeWidth={2}
              aria-hidden="true"
            />
            <span className="text-sm text-text-secondary">
              {title} wird im Hintergrund vorbereitet.
            </span>
          </div>
        ))}

      {state.phase === 'ready' && (
        <>
          <SettingsRow
            label={`${title} liegt bereit`}
            description={`Therascript startet beim Installieren neu.${
              state.autoUpdate
                ? ' Ohne Ihr Zutun wird es installiert, wenn Sie 10 Minuten nicht am Mac arbeiten oder Therascript beenden.'
                : ''
            }`}
          >
            {!state.installPending && (
              <button
                type="button"
                className={settingsButtonPrimary}
                onClick={() => void install()}
              >
                {title} installieren
              </button>
            )}
          </SettingsRow>
          {state.models.length > 0 && (
            <div className="mt-3">
              <UpdateParts state={state} />
            </div>
          )}
        </>
      )}

      {state.manualVersion && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-text-secondary">
            Version {state.manualVersion} ist verfügbar. {state.unsupportedReason} Die Anleitung
            zeigt, wie Sie die neue Version von Hand installieren.
          </p>
          <button type="button" className={settingsButton} onClick={openInstallGuide}>
            Anleitung öffnen
          </button>
        </div>
      )}

      {state.message && (
        <Notice tone="warn" role="status" className="mt-3">
          {state.message}
        </Notice>
      )}
    </div>
  )
}

/** Stand ohne bekanntes Update: gescheitert, aktuell oder noch nie geprüft. */
function IdleStatus({ state }: { state: AppUpdateState }): React.JSX.Element {
  if (state.checkFailed) {
    return (
      <span className="flex items-start gap-1.5">
        <AlertCircle
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-text"
          strokeWidth={2}
          aria-hidden="true"
        />
        Die Suche nach Updates ist nicht gelungen. Bitte prüfen Sie die Internetverbindung und
        versuchen Sie es später erneut.
      </span>
    )
  }
  if (!state.checkedAt) return <span>Noch nicht nach Updates gesucht.</span>
  return (
    <span className="flex items-center gap-1.5">
      <CheckCircle2 className="h-3.5 w-3.5 text-success" strokeWidth={2.5} aria-hidden="true" />
      Therascript ist aktuell.
    </span>
  )
}

/** Teile des Updates mit Grösse und Summe (AK 3); nur nötig, wenn Modelle dabei sind. */
function UpdateParts({ state }: { state: AppUpdateState }): React.JSX.Element | null {
  if (state.models.length === 0) return null
  return (
    <ul className="space-y-1 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary">
      {state.version && state.appSizeBytes !== null && (
        <PartRow label={`Therascript ${state.version}`} sizeBytes={state.appSizeBytes} />
      )}
      {state.models.map((model) => (
        <PartRow
          key={model.id}
          label={`${model.label} (${model.kind === 'new' ? 'neu für diese Version' : 'neue Fassung'})`}
          sizeBytes={model.sizeBytes}
        />
      ))}
      {state.sizeBytes !== null && (
        <li className="flex justify-between gap-4 border-t border-border pt-1 font-medium text-text-primary">
          <span>Gesamt</span>
          <span className="tabular-nums">{formatBytes(state.sizeBytes)}</span>
        </li>
      )}
    </ul>
  )
}

function PartRow({ label, sizeBytes }: { label: string; sizeBytes: number }): React.JSX.Element {
  return (
    <li className="flex justify-between gap-4">
      <span>{label}</span>
      <span className="shrink-0 tabular-nums">{formatBytes(sizeBytes)}</span>
    </li>
  )
}
