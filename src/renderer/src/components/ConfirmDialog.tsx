import { useEffect, useRef } from 'react'
import { DialogShell } from './DialogShell'

export interface ConfirmDialogSection {
  /** Ohne: die Liste folgt direkt auf die Meldung. */
  heading?: string
  items: string[]
}

interface ConfirmDialogProps {
  title: string
  message: string
  /** Kurzform für einen einzigen Abschnitt «Gelöscht werden:». */
  details?: string[]
  /** Mehrere Abschnitte, z. B. «Gelöscht werden:» und «Erhalten bleiben:» (Epic #192). */
  sections?: ConfirmDialogSection[]
  confirmLabel: string
  destructive?: boolean
  /** Ersetzt den Satz «… nicht rückgängig …», wenn die Meldung das schon sagt. */
  closing?: string
  /** Die Aktion läuft: beide Knöpfe und Esc sind gesperrt. */
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  title,
  message,
  details,
  sections,
  confirmLabel,
  destructive,
  closing = 'Diese Aktion kann nicht rückgängig gemacht werden.',
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): React.JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const allSections: ConfirmDialogSection[] = [
    ...(details && details.length > 0 ? [{ heading: 'Gelöscht werden:', items: details }] : []),
    ...(sections ?? []).filter((section) => section.items.length > 0)
  ]

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  return (
    <DialogShell ariaLabel={title} onDismiss={busy ? () => {} : onCancel}>
      <h3 className="mb-2 text-base font-semibold text-text-primary [overflow-wrap:anywhere]">
        {title}
      </h3>
      <p className="mb-4 text-sm text-text-secondary [overflow-wrap:anywhere]">{message}</p>

      {allSections.map((section) => (
        <div key={section.heading ?? ''} className="mb-4">
          {section.heading && (
            <p className="mb-1 text-xs font-semibold text-text-secondary">{section.heading}</p>
          )}
          <ul className="list-inside list-disc text-xs text-text-secondary">
            {section.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ))}

      <p className="mb-4 text-xs text-text-secondary">{closing}</p>

      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          className="rounded-lg px-4 py-2 text-sm text-text-secondary hover:bg-surface-2"
          onClick={busy ? undefined : onCancel}
          aria-disabled={busy || undefined}
        >
          Abbrechen
        </button>
        <button
          className={`rounded-lg px-4 py-2 text-sm font-semibold text-white ${
            destructive
              ? 'bg-recording-solid hover:bg-recording-solid-hover'
              : 'bg-primary-solid hover:bg-primary-solid-hover'
          } aria-disabled:opacity-60`}
          onClick={busy ? undefined : onConfirm}
          aria-disabled={busy || undefined}
        >
          {confirmLabel}
        </button>
      </div>
    </DialogShell>
  )
}
