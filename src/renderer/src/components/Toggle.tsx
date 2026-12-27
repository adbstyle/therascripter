interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  /** Sichtbarer Bezeichner steht daneben — hier der zugängliche Name. */
  label: string
  disabled?: boolean
  /** Nicht schaltbar, aber fokussierbar — so bleibt `title` erreichbar. */
  locked?: boolean
  /** Abgeschwächt dargestellt. */
  dimmed?: boolean
  title?: string
}

/** Ein-/Aus-Schalter (role="switch"). */
export default function Toggle({
  checked,
  onChange,
  label,
  disabled,
  locked,
  dimmed,
  title
}: ToggleProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={locked || undefined}
      title={title}
      disabled={disabled}
      onClick={() => {
        if (!locked) onChange(!checked)
      }}
      className={`titlebar-no-drag relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-primary' : 'bg-surface-3'
      } ${dimmed ? 'opacity-50' : ''} ${locked ? 'cursor-default' : ''}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}
