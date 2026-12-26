import { useEffect, useId, useRef, useState } from 'react'
import { AI_CLIENTS } from '../../../../shared/ai/clients'
import type { AiConnectionRequest } from '../../../../shared/types/AiConnection'
import type { DossierListItem } from '../../../../shared/types/Dossier'
import {
  cleanDossierText,
  hasControlChars,
  isBlankDossierText
} from '../../../../shared/utils/dossier-normalize'
import { MAX_AI_CONNECTION_NAME_LENGTH } from '../../../../shared/validation/ai-schemas'
import { useToast } from '../../hooks/useToast'
import { readAiRequestDraft, writeAiRequestDraft } from '../../stores/aiRequestDrafts'
import { DossierFormField } from '../dossier/DossierFormField'
import { AiRightsTable } from './AiRightsTable'
import { toRightsList, toRightsMap, type AiRightsMap } from './aiRights'
import { AI_PAGE_TEXTS, AI_REQUEST_TEXTS as T, AI_RIGHTS_TEXTS } from './aiTexts'

export interface AiRequestFormProps {
  request: AiConnectionRequest
  /** null, solange die Liste lädt oder nicht geladen werden konnte. */
  dossiers: DossierListItem[] | null
  dossiersFailed: boolean
  onReloadDossiers: () => void
  /** Der USER beantwortet die Anfrage gerade (false: es hat nicht geklappt). */
  onAnswering: (requestId: string, answering: boolean) => void
  onAnswered: () => void
}

const PRIMARY_BUTTON =
  'rounded-lg bg-primary-solid px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50 aria-disabled:opacity-50'
const SECONDARY_BUTTON =
  'rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary aria-disabled:opacity-50'

/**
 * Anfrage einer KI-Anwendung (#260 AK 2–6): Name, Rechte je Patientendossier
 * und die Hinweise, die vor den Knöpfen stehen (AK 4, 9, 11, 13). Die Eingaben
 * leben so lange wie die Anfrage: weder ein Neuladen der Übersicht noch ein
 * Seitenwechsel ändert sie.
 */
export function AiRequestForm({
  request,
  dossiers,
  dossiersFailed,
  onReloadDossiers,
  onAnswering,
  onAnswered
}: AiRequestFormProps): React.JSX.Element {
  const toast = useToast()
  const { client, existing } = request
  const titleId = useId()
  const [name, setName] = useState(
    () => readAiRequestDraft(request.id)?.name ?? request.suggestedName
  )
  const [rights, setRights] = useState<AiRightsMap>(
    () => readAiRequestDraft(request.id)?.rights ?? toRightsMap(existing?.rights ?? [])
  )
  const [nameError, setNameError] = useState<string | undefined>()
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Ref zusätzlich zum State: zwei Klicks vor dem nächsten Rendern zählen einmal
  const busyRef = useRef(false)
  const nameRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)

  useEffect(() => {
    writeAiRequestDraft(request.id, { name, rights })
  }, [request.id, name, rights])

  /** `action` meldet true, wenn die Anfrage damit erledigt ist. */
  async function answer(action: () => Promise<boolean>, failedText: string): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setFailure(null)
    onAnswering(request.id, true)
    try {
      if (await action()) {
        onAnswered()
        return
      }
    } catch (error) {
      console.error('[KI-Verbindungen] Antwort auf die Anfrage fehlgeschlagen:', error)
      setFailure(failedText)
    }
    onAnswering(request.id, false)
    busyRef.current = false
    setBusy(false)
  }

  function accept(): void {
    const invalid = isBlankDossierText(name)
      ? T.nameEmpty
      : hasControlChars(name)
        ? T.nameInvalid
        : undefined
    if (invalid) {
      setNameError(invalid)
      nameRef.current?.focus()
      return
    }
    void answer(async () => {
      const result = await window.api.ai.accept(request.id, name, toRightsList(rights))
      if (result.ok) {
        toast.success(T.accepted(client, result.connection.name))
        return true
      }
      if (result.reason === 'request-gone') {
        toast.info(T.gone(client))
        return true
      }
      setNameError(T.nameTaken(cleanDossierText(name)))
      nameRef.current?.focus()
      return false
    }, T.acceptFailed)
  }

  function decline(): void {
    void answer(async () => {
      await window.api.ai.decline(request.id)
      toast.info(existing ? T.declinedKeeps(existing.name) : T.declined)
      return true
    }, T.declineFailed)
  }

  return (
    <section
      aria-labelledby={titleId}
      className="space-y-5 rounded-xl border border-primary bg-surface-0 p-5"
    >
      <div className="space-y-1">
        <h2
          id={titleId}
          tabIndex={-1}
          data-ai-request-heading={client}
          className="rounded-md text-base font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {T.title(client)}
        </h2>
        <p className="break-words text-sm text-text-secondary">
          {existing ? T.hasConnection(client, existing.name) : T.noConnection(client)}
        </p>
      </div>

      <div className="max-w-sm">
        <DossierFormField
          ref={nameRef}
          label={T.nameLabel}
          required
          maxLength={MAX_AI_CONNECTION_NAME_LENGTH}
          error={nameError}
          value={name}
          onChange={(value) => {
            setName(value)
            setNameError(undefined)
            setFailure(null)
          }}
        />
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-text-primary">{T.rightsHeading}</h3>
        {dossiers === null ? (
          dossiersFailed ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-error-text">
                {AI_RIGHTS_TEXTS.loadFailed}
              </p>
              <button type="button" className={SECONDARY_BUTTON} onClick={onReloadDossiers}>
                {AI_PAGE_TEXTS.retry}
              </button>
            </div>
          ) : (
            <p className="text-sm text-text-tertiary">{AI_RIGHTS_TEXTS.loading}</p>
          )
        ) : dossiers.length === 0 ? (
          <p className="text-sm text-text-secondary">{AI_RIGHTS_TEXTS.empty}</p>
        ) : (
          <AiRightsTable dossiers={dossiers} rights={rights} onChange={setRights} />
        )}
      </div>

      <div className="space-y-3 rounded-lg border border-warning-border bg-warning-bg px-4 py-3 text-warning-text">
        <h3 className="text-sm font-semibold">{T.beforeHeading}</h3>
        <Notice heading={T.dataHeading} text={T.data(client)} />
        <Notice heading={T.writeHeading} text={T.write(client)} />
        <Notice heading={T.scopeHeading} text={T.scope(client)} />
        <Notice heading={T.filesHeading} text={T.files} />
      </div>

      {failure && (
        <p role="alert" className="text-sm text-error-text">
          {failure}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={PRIMARY_BUTTON}
          aria-label={`${T.accept}: ${AI_CLIENTS[client].label}`}
          aria-disabled={busy || undefined}
          disabled={dossiers === null}
          onClick={accept}
        >
          {T.accept}
        </button>
        <button
          type="button"
          className={SECONDARY_BUTTON}
          aria-label={`${T.decline}: ${AI_CLIENTS[client].label}`}
          aria-disabled={busy || undefined}
          onClick={decline}
        >
          {T.decline}
        </button>
      </div>
    </section>
  )
}

function Notice({ heading, text }: { heading: string; text: string }): React.JSX.Element {
  return (
    <div className="space-y-0.5">
      <h4 className="text-xs font-semibold">{heading}</h4>
      <p className="text-sm">{text}</p>
    </div>
  )
}
