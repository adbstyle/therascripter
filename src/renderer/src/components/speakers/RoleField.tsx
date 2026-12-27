import { useEffect, useId, useRef, useState } from 'react'
import {
  MAX_ROLE_LENGTH,
  normalizeRole,
  PRESET_ROLES,
  roleProblem,
  type RoleProblem
} from '../../../../shared/utils/speakerRoles'

const PROBLEM_TEXTS: Record<Exclude<RoleProblem, 'empty'>, string> = {
  'too-long': `Höchstens ${MAX_ROLE_LENGTH} Zeichen.`,
  'invalid-chars': 'Eckige Klammern, Zeilenumbrüche und unsichtbare Zeichen sind nicht erlaubt.',
  reserved: 'Diese Bezeichnung ist für Platzhalter reserviert.'
}

const PRESET_KEYS = new Set(PRESET_ROLES.map(normalizeRole))

interface RoleFieldProps {
  value: string
  onChange: (role: string) => void
  /** Enter im Feld; nur mit gültiger Rolle. */
  onSubmit: () => void
  autoFocus?: boolean
}

/** Rolle einer Person (#257): vorgegebene, bereits verwendete eigene oder freie Eingabe. */
export function RoleField({
  value,
  onChange,
  onSubmit,
  autoFocus = false
}: RoleFieldProps): React.JSX.Element {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [customRoles, setCustomRoles] = useState<string[]>([])

  useEffect(() => {
    let active = true
    window.api.speakers.customRoles().then(
      (roles) => {
        if (active) setCustomRoles(roles)
      },
      // Ohne eigene Rollen bleiben Vorgaben und freie Eingabe
      () => {}
    )
    return () => {
      active = false
    }
  }, [])

  const problem = roleProblem(value)
  const error = problem && problem !== 'empty' ? PROBLEM_TEXTS[problem] : null
  const isCustom = problem === null && !PRESET_KEYS.has(normalizeRole(value))
  const message =
    error ??
    (isCustom
      ? 'Diese Rolle erscheint auch in pseudonymisierten Texten. Geben Sie keinen Namen ein.'
      : null)

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-semibold text-text-secondary">
        Rolle
      </label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        maxLength={MAX_ROLE_LENGTH}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? `${id}-message` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (problem === null) onSubmit()
        }}
        className={`rounded-md border bg-surface-0 px-2 py-1.5 text-sm text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          error ? 'border-error-text' : 'border-border-strong'
        }`}
      />
      {message && (
        <p
          id={`${id}-message`}
          className={`text-xs leading-4 ${error ? 'text-error-text' : 'text-text-secondary'}`}
        >
          {message}
        </p>
      )}
      <ul aria-label="Rollen zur Auswahl" className="flex flex-wrap gap-1">
        {[...PRESET_ROLES, ...customRoles].map((role) => (
          <li key={role} className="min-w-0 max-w-full">
            <button
              type="button"
              aria-pressed={normalizeRole(role) === normalizeRole(value)}
              title={role}
              onClick={() => {
                onChange(role)
                // Enter schliesst die Wahl ab
                inputRef.current?.focus()
              }}
              className="block max-w-full truncate rounded-full border border-border px-2 py-0.5 text-xs text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary aria-pressed:border-primary aria-pressed:text-text-primary"
            >
              {role}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
