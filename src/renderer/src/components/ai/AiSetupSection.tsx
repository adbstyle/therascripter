import { TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AiClientKey } from '../../../../shared/ai/clients'
import { AI_CLIENTS } from '../../../../shared/ai/clients'
import type { AiAppStatus, AiOverview } from '../../../../shared/types/AiConnection'
import { useToast } from '../../hooks/useToast'
import { ConfirmDialog } from '../ConfirmDialog'
import { AI_CONNECT_SENTENCE, AI_SETUP_TEXTS as T } from './aiTexts'

const BUTTON =
  'shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 aria-disabled:opacity-50'
const PRIMARY_BUTTON =
  'shrink-0 rounded-lg bg-primary-solid px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50 aria-disabled:opacity-50'

interface AiSetupSectionProps {
  overview: AiOverview
  /** Vor bzw. nach einem Entfernen, das die offene Anfrage mitnimmt. */
  onRemoving: (client: AiClientKey, removing: boolean) => void
  onChanged: () => void
}

/**
 * «So verbinden Sie eine KI-Anwendung» (#260 AK 1, 10, 12, 14): einrichten,
 * neu starten, Satz absenden, Rechte festlegen.
 */
export function AiSetupSection({
  overview,
  onRemoving,
  onChanged
}: AiSetupSectionProps): React.JSX.Element {
  const toast = useToast()
  const headingId = useId()
  const blockedId = useId()
  const [busy, setBusy] = useState<AiClientKey | null>(null)
  const busyRef = useRef(false)
  const [confirming, setConfirming] = useState<AiClientKey | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const focusRow = useRef<AiClientKey | null>(null)

  // «Einrichten» und «Entfernen» lösen einander ab: der Fokus bleibt in der Zeile
  useEffect(() => {
    if (!focusRow.current || document.activeElement !== document.body) return
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-client="${focusRow.current}"] button:enabled`)
      ?.focus()
    focusRow.current = null
  }, [overview])

  const connectionName = (client: AiClientKey): string | null =>
    overview.connections.find((c) => c.client === client)?.name ?? null
  const hasRequest = (client: AiClientKey): boolean =>
    overview.requests.some((r) => r.client === client)

  async function run(client: AiClientKey, action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    focusRow.current = client
    setBusy(client)
    try {
      await action()
    } catch (error) {
      console.error('[KI-Verbindungen] Einrichtung fehlgeschlagen:', error)
      toast.error(T.actionFailed)
    } finally {
      busyRef.current = false
      setBusy(null)
      onChanged()
    }
  }

  const setUp = (client: AiClientKey): Promise<void> =>
    run(client, async () => {
      const result = await window.api.ai.setUp(client)
      if (result.ok) toast.success(T.setUpDone(client))
      else toast.error(T.setUpFailed(client, result.reason))
    })

  const remove = (client: AiClientKey, confirmed: boolean): Promise<void> =>
    run(client, async () => {
      const name = connectionName(client)
      let removed = false
      onRemoving(client, true)
      try {
        const result = await window.api.ai.remove(client, confirmed)
        if (result.ok) {
          removed = true
          toast.success(T.removed(client, name))
        } else if (result.reason === 'has-connection') {
          // Ob eine Verbindung besteht, entscheidet der Main-Prozess (AK 12)
          setConfirming(client)
        } else {
          toast.error(T.removeFailed(client, result.reason))
        }
      } finally {
        if (!removed) onRemoving(client, false)
      }
    })

  function actions(app: AiAppStatus): ReactNode {
    const { client, state } = app
    if (state === 'unreadable') return null
    // Ohne die KI-Anwendung gibt es nur noch eine übrig gebliebene Verbindung aufzuräumen
    if (state === 'absent' && connectionName(client) === null) return null
    // Eine Verbindung muss sich auch löschen lassen, wenn der Eintrag anderswo verschwand
    const canRemove = state !== 'not-set-up' || connectionName(client) !== null
    const canSetUp = state === 'not-set-up' || state === 'other-copy'
    const button = (
      action: string,
      className: string,
      onClick: () => void,
      disabled = false
    ): ReactNode => (
      <button
        type="button"
        className={className}
        aria-label={T.actionLabel(action, client)}
        aria-disabled={busy !== null || undefined}
        aria-describedby={disabled ? blockedId : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        {action}
      </button>
    )
    return (
      <div className="flex shrink-0 gap-2">
        {canSetUp &&
          button(
            state === 'other-copy' ? T.setUpAgain : T.setUp,
            PRIMARY_BUTTON,
            () => void setUp(client),
            !overview.canSetUp
          )}
        {canRemove && button(T.remove, BUTTON, () => void remove(client, false))}
      </div>
    )
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-sm font-semibold text-text-primary">
        {T.heading}
      </h2>
      <ol className="list-decimal space-y-4 pl-5 text-sm text-text-secondary marker:font-semibold marker:text-text-primary">
        <li className="space-y-2">
          <p className="font-medium text-text-primary">{T.setUpTitle}</p>
          <p>{T.setUpText}</p>
          {!overview.canSetUp && (
            <p
              id={blockedId}
              className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-warning-text"
            >
              <TriangleAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                strokeWidth={2}
                aria-hidden
              />
              {T.notInApplications}
            </p>
          )}
          <ul
            ref={listRef}
            aria-label={T.appsLabel}
            className="divide-y divide-border rounded-lg border border-border"
          >
            {overview.apps.map((app) => (
              <li
                key={app.client}
                data-client={app.client}
                className="flex items-center justify-between gap-4 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-medium text-text-primary">{AI_CLIENTS[app.client].label}</p>
                  <p
                    className={`break-words text-xs ${
                      app.state === 'unreadable' ? 'text-error-text' : 'text-text-tertiary'
                    }`}
                  >
                    {T.status(
                      app.client,
                      app.state,
                      connectionName(app.client),
                      hasRequest(app.client)
                    )}
                  </p>
                </div>
                {actions(app)}
              </li>
            ))}
          </ul>
        </li>
        <li className="space-y-1">
          <p className="font-medium text-text-primary">{T.restartTitle}</p>
          <p>{T.restartText}</p>
        </li>
        <li className="space-y-2">
          <p className="font-medium text-text-primary">{T.sentenceTitle}</p>
          <CopySentence />
        </li>
        <li className="space-y-1">
          <p className="font-medium text-text-primary">{T.rightsTitle}</p>
          <p>{T.rightsText}</p>
        </li>
      </ol>

      {confirming && (
        <ConfirmDialog
          title={T.confirmTitle(confirming)}
          message={T.confirmText(confirming, connectionName(confirming), hasRequest(confirming))}
          confirmLabel={T.confirm}
          destructive
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const client = confirming
            setConfirming(null)
            void remove(client, true)
          }}
        />
      )}
    </section>
  )
}

function CopySentence(): React.JSX.Element {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(AI_CONNECT_SENTENCE)
    } catch {
      toast.error(T.copyFailed)
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-1 px-3 py-2">
      <p className="min-w-0 flex-1 select-text text-text-primary">{AI_CONNECT_SENTENCE}</p>
      <button type="button" className={BUTTON} onClick={() => void copy()}>
        {copied ? T.copied : T.copy}
      </button>
      <span role="status" className="sr-only">
        {copied ? T.copiedStatus : ''}
      </span>
    </div>
  )
}
