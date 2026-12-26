import { useRef, useState } from 'react'
import type { KeyboardEvent, Ref } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '../ConfirmDialog'
import { RoleField } from '../speakers/RoleField'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useToast } from '../../hooks/useToast'
import { pluralize } from '../../utils/dossierFormat'
import { roleProblem } from '../../../../shared/utils/speakerRoles'
import type {
  DossierPerson,
  PersonResult,
  RemovePersonResult
} from '../../../../shared/types/Speakers'

type FailureReason = Extract<PersonResult | RemovePersonResult, { ok: false }>['reason'] | 'error'

const REASON_TEXTS: Record<Exclude<FailureReason, 'not-found'>, string> = {
  owner: 'Klient:in 1 gehört fest zum Dossier.',
  'invalid-role': 'Diese Rolle ist nicht erlaubt.',
  error: 'Bitte versuchen Sie es erneut.'
}
const PERSON_GONE = 'Es gibt sie nicht mehr.'
const DOSSIER_GONE = 'Dieses Patientendossier gibt es nicht mehr.'

const ICON_BUTTON =
  'inline-flex h-7 w-7 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

const personName = (person: DossierPerson): string => `${person.role} ${person.number}`

const sessionCountLabel = (count: number): string =>
  count === 0 ? 'Keine Sitzungen' : pluralize(count, 'Sitzung', 'Sitzungen')

function removalMessage(count: number): string {
  const speakers = count === 1 ? 'Der Sprecher heisst' : 'Die Sprecher heissen'
  return `Die Person ist in ${pluralize(count, 'Sitzung', 'Sitzungen')} zugeordnet. ${speakers} dort danach wieder zum Beispiel «Person A».`
}

/** Grund des Scheiterns, null bei Erfolg. */
async function failureOf(
  request: Promise<PersonResult | RemovePersonResult>
): Promise<FailureReason | null> {
  try {
    const result = await request
    return result.ok ? null : result.reason
  } catch {
    return 'error'
  }
}

interface DossierPeopleProps {
  dossierId: string
  /** Die Überschrift dient auch als Fokusziel der Seite. */
  headingRef?: Ref<HTMLHeadingElement>
}

/**
 * Personen eines Patientendossiers (#257), unter den Stammdaten. Klient:in 1
 * gehört fest zum Dossier. Eine Änderung wirkt sofort in allen Sitzungen; die
 * Liste folgt über `sessions:changed`/`dossiers:changed`.
 */
export function DossierPeople({ dossierId, headingRef }: DossierPeopleProps): React.JSX.Element {
  const toast = useToast()
  const people = useLiveQuery<DossierPerson[]>(
    () => window.api.speakers.people(dossierId),
    [
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    []
  )
  /** Offenes Formular: neue Person oder Rolle der Person mit dieser ID. */
  const [form, setForm] = useState<'add' | { personId: string } | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  /** Knopf, der das Formular geöffnet hat. */
  const triggerRef = useRef<HTMLElement | null>(null)
  // Doppeltes Enter bzw. Doppelklick: eine zweite Änderung wartet nicht, sie entfällt.
  // Gilt, bis die Liste neu geladen ist — vorher zeigt sie den Stand von vor der Änderung.
  const busyRef = useRef(false)

  const removing = people.data.find((person) => person.id === removingId)

  function toggleForm(
    next: 'add' | { personId: string },
    open: boolean,
    trigger: HTMLElement
  ): void {
    if (busyRef.current) return
    triggerRef.current = trigger
    setForm(open ? null : next)
  }

  function closeForm(focusTarget: HTMLElement | null): void {
    setForm(null)
    returnFocus(focusTarget)
  }

  /** Nimmt den Fokus nicht weg, wenn der User inzwischen anderswo arbeitet. */
  function returnFocus(target: HTMLElement | null): void {
    const active = document.activeElement
    if (active === document.body || sectionRef.current?.contains(active)) target?.focus()
  }

  async function change(
    request: () => Promise<PersonResult | RemovePersonResult>,
    failureText: string,
    goneText: string
  ): Promise<FailureReason | null> {
    busyRef.current = true
    const failure = await failureOf(request())
    if (failure !== null) {
      const reason = failure === 'not-found' ? goneText : REASON_TEXTS[failure]
      toast.error(`${failureText}: ${reason}`)
    }
    await people.refresh()
    busyRef.current = false
    return failure
  }

  async function add(role: string): Promise<void> {
    if (busyRef.current) return
    const failure = await change(
      () => window.api.speakers.addPerson(dossierId, role),
      'Die Person konnte nicht hinzugefügt werden',
      DOSSIER_GONE
    )
    if (failure === null) closeForm(triggerRef.current)
  }

  async function changeRole(personId: string, role: string): Promise<void> {
    if (busyRef.current) return
    const failure = await change(
      () => window.api.speakers.changeRole(personId, role),
      'Die Rolle der Person konnte nicht geändert werden',
      PERSON_GONE
    )
    if (failure === null) closeForm(triggerRef.current)
    else if (failure === 'not-found') closeForm(addRef.current)
  }

  async function remove(personId: string): Promise<void> {
    if (busyRef.current) return
    const failure = await change(
      () => window.api.speakers.removePerson(personId),
      'Die Person konnte nicht entfernt werden',
      PERSON_GONE
    )
    // Mit der Person verschwindet auch der Knopf, der den Fokus hatte
    if (failure === null || failure === 'not-found') returnFocus(addRef.current)
  }

  return (
    <section
      ref={sectionRef}
      aria-label="Personen"
      className="flex min-w-0 max-w-[380px] flex-col gap-3 rounded-xl border border-border bg-surface-1 p-5"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-semibold text-text-primary focus:outline-none"
      >
        Personen
      </h2>

      {people.error !== null && (
        <div role="alert" className="flex flex-col items-start gap-1.5 text-xs text-error-text">
          <p>Die Personen konnten nicht geladen werden.</p>
          <button
            type="button"
            onClick={() => void people.refresh()}
            className="font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Erneut versuchen
          </button>
        </div>
      )}

      {people.data.length > 0 && (
        <ul className="flex flex-col gap-1">
          {people.data.map((person) => {
            const name = personName(person)
            const editing = typeof form === 'object' && form?.personId === person.id
            return (
              <li key={person.id} className="flex min-w-0 flex-col gap-2">
                <div className="flex min-h-7 items-center gap-1">
                  <span
                    data-person
                    className="min-w-0 flex-1 break-words text-sm text-text-primary"
                  >
                    {name}
                    <span className="text-text-secondary">
                      {` · ${sessionCountLabel(person.sessionCount)}`}
                    </span>
                  </span>
                  {!person.isOwner && (
                    <>
                      <button
                        type="button"
                        aria-label={`Rolle von ${name} ändern`}
                        title="Rolle ändern"
                        aria-expanded={editing}
                        onClick={(e) =>
                          toggleForm({ personId: person.id }, editing, e.currentTarget)
                        }
                        className={ICON_BUTTON}
                      >
                        <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`${name} entfernen`}
                        title="Entfernen"
                        onClick={(e) => {
                          // Zweiter Klick eines Doppelklicks: die Liste ist nachgerückt
                          if (e.detail > 1 || busyRef.current) return
                          if (person.sessionCount > 0) setRemovingId(person.id)
                          else void remove(person.id)
                        }}
                        className={ICON_BUTTON}
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                      </button>
                    </>
                  )}
                </div>
                {editing && (
                  <RoleForm
                    label={`Rolle von ${name} ändern`}
                    initialRole={person.role}
                    submitLabel="Übernehmen"
                    onSubmit={(role) => void changeRole(person.id, role)}
                    onCancel={() => closeForm(triggerRef.current)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}

      <button
        ref={addRef}
        type="button"
        aria-expanded={form === 'add'}
        onClick={(e) => toggleForm('add', form === 'add', e.currentTarget)}
        className="-ml-2 flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-sm font-medium text-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Plus className="h-4 w-4" strokeWidth={2} aria-hidden />
        Person hinzufügen
      </button>
      {form === 'add' && (
        <RoleForm
          label="Neue Person"
          initialRole=""
          submitLabel="Hinzufügen"
          onSubmit={(role) => void add(role)}
          onCancel={() => closeForm(triggerRef.current)}
        />
      )}

      {removing && (
        <ConfirmDialog
          title={`${personName(removing)} entfernen?`}
          message={removalMessage(removing.sessionCount)}
          confirmLabel="Person entfernen"
          destructive
          onConfirm={() => {
            setRemovingId(null)
            void remove(removing.id)
          }}
          onCancel={() => setRemovingId(null)}
        />
      )}
    </section>
  )
}

interface RoleFormProps {
  label: string
  initialRole: string
  submitLabel: string
  onSubmit: (role: string) => void
  onCancel: () => void
}

function RoleForm({
  label,
  initialRole,
  submitLabel,
  onSubmit,
  onCancel
}: RoleFormProps): React.JSX.Element {
  const [role, setRole] = useState(initialRole)

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    onCancel()
  }

  return (
    <div
      role="group"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <RoleField value={role} onChange={setRole} onSubmit={() => onSubmit(role)} autoFocus />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-3 py-1 text-sm font-medium text-text-secondary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Abbrechen
        </button>
        <button
          type="button"
          disabled={roleProblem(role) !== null}
          onClick={() => onSubmit(role)}
          className="rounded-md bg-primary-solid px-3 py-1 text-sm font-medium text-white hover:bg-primary-solid-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  )
}
