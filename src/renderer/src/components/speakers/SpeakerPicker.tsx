import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent, KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { computePopoverPlacement } from '../../hooks/usePopoverPlacement'
import { trapFocus } from '../../utils/focusTrap'
import { roleProblem, SELF_NAME } from '../../../../shared/utils/speakerRoles'
import type {
  AssignedSpeaker,
  DossierPerson,
  SpeakerTarget
} from '../../../../shared/types/Speakers'
import { RoleField } from './RoleField'

const ANCHOR_GAP = 4

interface SpeakerPickerProps {
  /** Element, an dem die Auswahl hängt: Name im Text oder Knopf in der Übersicht. */
  anchor: HTMLElement
  /** «Person A» — unabhängig vom zugeordneten Namen. */
  speakerLabel: string
  assigned: AssignedSpeaker | undefined
  /** null ohne Dossier: nur der User selbst ist wählbar. */
  dossierId: string | null
  dossierCount: number
  onSelect: (target: SpeakerTarget) => void
  onNewPerson: (role: string) => void
  /** Bei `returnFocus` gibt der Aufrufer den Fokus an `anchor` zurück. */
  onClose: (returnFocus: boolean) => void
}

/** Auswahl der Person zu einem Sprecher (#257), im Portal am Auslöser. */
export function SpeakerPicker({
  anchor,
  speakerLabel,
  assigned,
  dossierId,
  dossierCount,
  onSelect,
  onNewPerson,
  onClose
}: SpeakerPickerProps): React.JSX.Element {
  const popoverRef = useRef<HTMLDivElement>(null)
  const [adding, setAdding] = useState(false)
  const [role, setRole] = useState('')
  const [position, setPosition] = useState<CSSProperties>({ left: 0, top: 0 })

  const { data: people, loading } = useLiveQuery<DossierPerson[]>(
    async () => (dossierId === null ? [] : window.api.speakers.people(dossierId)),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    []
  )

  const measure = useCallback(() => {
    const el = popoverRef.current
    if (!el) return
    const rect = anchor.getBoundingClientRect()
    const { side, offsetX, maxHeight } = computePopoverPlacement({
      anchor: rect,
      width: el.offsetWidth,
      naturalHeight: el.scrollHeight,
      bounds: { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth }
    })
    setPosition({
      left: rect.left + offsetX,
      maxHeight,
      ...(side === 'bottom'
        ? { top: rect.bottom + ANCHOR_GAP }
        : { bottom: window.innerHeight - rect.top + ANCHOR_GAP })
    })
  }, [anchor])

  // Neu gemessen, wenn sich der Inhalt ändert (Personen geladen, Rolle eingeben)
  useLayoutEffect(measure, [measure, people, loading, adding])
  useEffect(() => {
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [measure])

  // Erst mit geladenen Personen sichtbar; verborgene Elemente nehmen keinen Fokus
  useLayoutEffect(() => {
    if (loading || adding) return
    const popover = popoverRef.current
    const selected = popover?.querySelector<HTMLElement>('[data-option][aria-pressed="true"]')
    ;(selected ?? popover?.querySelector<HTMLElement>('[data-option]'))?.focus()
  }, [loading, adding])

  useEffect(() => {
    function onMouseDown(event: MouseEvent): void {
      const target = event.target as Node
      if (popoverRef.current?.contains(target) || anchor.contains(target)) return
      onClose(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [anchor, onClose])

  // Fokus geht anderswohin (z. B. Suchfenster): die Auswahl schliesst
  function onBlur(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget
    if (!(next instanceof Node)) return
    if (!popoverRef.current?.contains(next) && !anchor.contains(next)) onClose(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
    } else if (event.key === 'Tab') {
      trapFocus(event.nativeEvent, popoverRef.current)
    } else if (!adding && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-option]')]
      const step = event.key === 'ArrowDown' ? 1 : -1
      const index = options.indexOf(document.activeElement as HTMLButtonElement)
      options[(index + step + options.length) % options.length]?.focus()
    }
  }

  function select(target: SpeakerTarget): void {
    onSelect(target)
    onClose(true)
  }

  function submitRole(): void {
    onNewPerson(role)
    onClose(true)
  }

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`${speakerLabel} zuordnen`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      style={{ ...position, visibility: loading ? 'hidden' : undefined }}
      className="fixed z-50 flex w-[280px] flex-col overflow-y-auto rounded-lg border border-border bg-surface-1 py-1 text-left shadow-lg focus:outline-none"
    >
      {adding ? (
        <div className="flex flex-col gap-3 px-3 py-2">
          <RoleField value={role} onChange={setRole} onSubmit={submitRole} autoFocus />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="rounded-md px-3 py-1 text-sm font-medium text-text-secondary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Abbrechen
            </button>
            <button
              type="button"
              disabled={roleProblem(role) !== null}
              onClick={submitRole}
              className="rounded-md bg-primary-solid px-3 py-1 text-sm font-medium text-white hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              Hinzufügen
            </button>
          </div>
        </div>
      ) : (
        <>
          <Option
            label={`${SELF_NAME} (Ich)`}
            supporting={dossierCount > 1 ? 'Gilt in allen Dossiers dieser Sitzung' : undefined}
            selected={assigned?.personId === null}
            onClick={() => select({ kind: 'self' })}
          />
          {people.map((person) => (
            <Option
              key={person.id}
              label={`${person.role} ${person.number}`}
              selected={assigned?.personId === person.id}
              onClick={() => select({ kind: 'person', personId: person.id })}
            />
          ))}
          {dossierId !== null && <Option label="Neue Person …" onClick={() => setAdding(true)} />}
          <Option
            label="Nicht zugeordnet"
            selected={assigned === undefined}
            onClick={() => select({ kind: 'none' })}
          />
        </>
      )}
    </div>,
    document.body
  )
}

interface OptionProps {
  label: string
  supporting?: string
  /** Fehlt bei «Neue Person …»: kein Zustand, sondern eine Aktion. */
  selected?: boolean
  onClick: () => void
}

function Option({ label, supporting, selected, onClick }: OptionProps): React.JSX.Element {
  return (
    <button
      type="button"
      data-option
      aria-pressed={selected}
      onClick={onClick}
      className="flex w-full shrink-0 items-start gap-2 px-3 py-2 text-left text-sm text-text-primary transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="break-words">{label}</span>
        {supporting && <span className="text-xs text-text-tertiary">{supporting}</span>}
      </span>
      {selected && (
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" strokeWidth={2} aria-hidden />
      )}
    </button>
  )
}
