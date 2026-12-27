import { useId } from 'react'
import { ExternalLink, Trash2, TriangleAlert } from 'lucide-react'
import type { ModelCatalogEntry } from '../../../../shared/validation/model-catalog-schemas'
import { describeBackgroundModel } from '../../utils/backgroundModelStatus'
import { formatBytes } from '../../utils/formatBytes'
import { formatModelLanguage } from '../../utils/modelLanguage'
import Toggle from '../Toggle'
import { deriveModelStatus, MODEL_STATUS_SUFFIX } from './modelStatus'
import { settingsButton, settingsIconButton } from './settingsStyles'
import { tooltip } from '../tooltip/tooltip'

/** Gerüst einer Modellzeile: Name, Angaben und Beschreibung, rechts die Bedienung. */
export function ModelRowFrame({
  name,
  hfRepo,
  meta,
  description,
  actions,
  children
}: {
  name: string
  hfRepo?: string
  meta?: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  /** Unter der Zeile über die ganze Breite (Fortschritt, Hinweise). */
  children?: React.ReactNode
}): React.JSX.Element {
  const nameId = useId()
  return (
    <div role="group" aria-labelledby={nameId} className="border-t border-border px-4 py-3.5">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 id={nameId} className="text-sm font-semibold text-text-primary">
              {name}
            </h4>
            {hfRepo && (
              <a
                href={`https://huggingface.co/${hfRepo}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${name} auf HuggingFace ansehen`}
                {...tooltip('Auf HuggingFace ansehen')}
                className="titlebar-no-drag inline-flex h-[22px] w-[22px] items-center justify-center rounded text-text-secondary transition-colors hover:bg-surface-2 hover:text-text-primary"
              >
                <ExternalLink className="h-[13px] w-[13px]" strokeWidth={1.75} aria-hidden="true" />
              </a>
            )}
          </div>
          {meta && <div className="mt-0.5 text-xs text-text-secondary">{meta}</div>}
          {description && <p className="mt-1 text-sm text-text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

export function ModelProgress({
  value,
  label,
  text
}: {
  value: number
  label: string
  text?: string
}): React.JSX.Element {
  return (
    <div className="mt-2 flex items-center gap-3">
      <div
        className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2"
        role="progressbar"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full bg-primary transition-all" style={{ width: `${value}%` }} />
      </div>
      {text && <span className="text-xs text-text-secondary">{text}</span>}
    </div>
  )
}

interface Props {
  model: ModelCatalogEntry
  /** Dieses Modell wird gerade auf Klick geladen. */
  downloading?: boolean
  progress?: number
  /** Irgendein Download läuft, auch im Hintergrund. */
  busy?: boolean
  /** Einziges Pflichtmodell seiner Gruppe: immer aktiv. */
  fixed?: boolean
  /** Optionale Gruppe: das aktive Modell darf ausgeschaltet und gelöscht werden. */
  optional?: boolean
  /** `false` für gekoppelte Pakete und Pipelines. */
  deletable?: boolean
  onDownload?: () => void
  onCancelDownload?: () => void
  onDelete?: () => void
  onActivate?: () => void
  onDeactivate?: () => void
}

/** Zeile eines Katalogmodells. */
export default function ModelRow({
  model,
  downloading = false,
  progress,
  busy = false,
  fixed = false,
  optional = false,
  deletable = true,
  onDownload,
  onCancelDownload,
  onDelete,
  onActivate,
  onDeactivate
}: Props): React.JSX.Element {
  // Lädt die App selbst im Hintergrund nach: kein Download-Knopf, nur der Zustand
  const loadsInBackground = model.backgroundDownload === true && !model.isInstalled
  const backgroundState = loadsInBackground ? model.backgroundState : undefined
  const status = deriveModelStatus({ ...model, backgroundState })
  const alwaysActive = fixed && model.isActive
  const suffix = downloading
    ? undefined
    : alwaysActive && model.isInstalled
      ? 'Immer aktiv'
      : MODEL_STATUS_SUFFIX[status]

  const warn = status === 'inconsistent' || status === 'background-failed'

  const parts = [
    ...(model.languages ?? []).map(formatModelLanguage),
    ...(model.sizeBytes > 0 ? [formatBytes(model.sizeBytes)] : [])
  ]
  const meta =
    parts.length > 0 || suffix ? (
      <>
        {parts.join(' · ')}
        {parts.length > 0 && suffix ? ' · ' : ''}
        {suffix && (
          <span className={warn ? 'text-warning-text' : undefined}>
            {warn && (
              <TriangleAlert
                className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-warning"
                strokeWidth={2}
                aria-hidden
              />
            )}
            {suffix}
          </span>
        )}
      </>
    ) : undefined

  const hasSwitch = model.isInstalled && !downloading
  // Ein aktives Pflichtmodell wechselt man, indem man ein anderes einschaltet
  const locked = busy || (model.isActive && !optional)
  const canDelete =
    deletable &&
    !model.isRequired &&
    model.isInstalled &&
    (!model.isActive || optional) &&
    !downloading &&
    !busy
  const switchTitle = alwaysActive
    ? 'Wird immer gebraucht'
    : busy
      ? 'Während eines Downloads nicht möglich'
      : !model.isActive
        ? 'Einschalten'
        : optional
          ? 'Ausschalten'
          : 'Aktiv. Zum Wechseln ein anderes Modell einschalten'

  return (
    <ModelRowFrame
      name={model.label}
      hfRepo={model.hfRepo}
      meta={meta}
      description={model.description}
      actions={
        <>
          {downloading && (
            <button
              type="button"
              className={settingsButton}
              onClick={onCancelDownload}
              aria-label="Download abbrechen"
            >
              Abbrechen
            </button>
          )}
          {!downloading && !model.isInstalled && !loadsInBackground && (
            <button
              type="button"
              className={settingsButton}
              onClick={onDownload}
              disabled={busy}
              aria-label={`${model.label} herunterladen`}
              title={busy ? 'Während eines Downloads nicht möglich' : 'Herunterladen'}
            >
              Herunterladen
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className={`${settingsIconButton} hover:!bg-error-bg hover:!text-error-text`}
              onClick={onDelete}
              aria-label={`${model.label} löschen`}
              {...tooltip('Löschen')}
            >
              <Trash2 className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          {hasSwitch && (
            <Toggle
              checked={model.isActive}
              onChange={(on) => (on ? onActivate?.() : onDeactivate?.())}
              label={`${model.label} verwenden`}
              title={switchTitle}
              locked={locked}
              dimmed={alwaysActive || busy}
            />
          )}
        </>
      }
    >
      {loadsInBackground && (
        <>
          {backgroundState?.status === 'downloading' && (
            <ModelProgress value={backgroundState.progress} label={`${model.label} wird geladen`} />
          )}
          <p className="mt-1 text-xs text-text-secondary">
            {backgroundState
              ? describeBackgroundModel(backgroundState)
              : 'Therascript lädt das Modell im Hintergrund.'}
          </p>
        </>
      )}
      {downloading && progress !== undefined && (
        <ModelProgress
          value={progress}
          label={`${model.label} wird heruntergeladen`}
          text={`Lädt herunter … ${progress} %`}
        />
      )}
    </ModelRowFrame>
  )
}
