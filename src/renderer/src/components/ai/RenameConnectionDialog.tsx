import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { AiConnection } from '../../../../shared/types/AiConnection'
import { cleanDossierText } from '../../../../shared/utils/dossier-normalize'
import { MAX_AI_CONNECTION_NAME_LENGTH } from '../../../../shared/validation/ai-schemas'
import { useToast } from '../../hooks/useToast'
import { DialogShell } from '../DialogShell'
import { DossierFormField } from '../dossier/DossierFormField'
import { AI_CONNECTION_TEXTS as T, AI_REQUEST_TEXTS } from './aiTexts'
import { connectionNameError } from './connectionName'

interface RenameConnectionDialogProps {
  connection: AiConnection
  onClose: () => void
  onUpdated: (connection: AiConnection) => void
  onChanged: () => void
}

/** Verbindung umbenennen (#240 AK 2). */
export function RenameConnectionDialog({
  connection,
  onClose,
  onUpdated,
  onChanged
}: RenameConnectionDialogProps): React.JSX.Element {
  const toast = useToast()
  const [name, setName] = useState(connection.name)
  const [nameError, setNameError] = useState<string | undefined>()
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const nameRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)

  useEffect(() => {
    nameRef.current?.focus()
    nameRef.current?.select()
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  function reject(message: string): void {
    setNameError(message)
    nameRef.current?.focus()
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busyRef.current) return
    const invalid = connectionNameError(name)
    if (invalid) return reject(invalid)
    if (cleanDossierText(name) === connection.name) return onClose()

    busyRef.current = true
    setBusy(true)
    setFailure(null)
    try {
      const result = await window.api.ai.rename(connection.id, name)
      if (!mounted.current) return
      if (result.ok) {
        onUpdated(result.connection)
        toast.success(T.renamed(result.connection.name))
        onClose()
        return
      }
      if (result.reason === 'connection-gone') {
        toast.info(T.gone)
        onChanged()
        onClose()
        return
      }
      reject(AI_REQUEST_TEXTS.nameTaken(cleanDossierText(name)))
    } catch (error) {
      console.error('[KI-Verbindungen] Umbenennen fehlgeschlagen:', error)
      if (mounted.current) setFailure(T.renameFailed)
    }
    busyRef.current = false
    if (mounted.current) setBusy(false)
  }

  return (
    <DialogShell ariaLabel={T.renameTitle} onDismiss={busy ? () => undefined : onClose}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <h3 className="text-base font-semibold text-text-primary">{T.renameTitle}</h3>
        <DossierFormField
          ref={nameRef}
          label={T.newName}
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
        {failure && (
          <p role="alert" className="text-sm text-error-text">
            {failure}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {T.cancel}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-primary-solid px-4 py-2 text-sm font-medium text-white hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-50"
          >
            {T.save}
          </button>
        </div>
      </form>
    </DialogShell>
  )
}
