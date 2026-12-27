/** Bausteine der Bereiche im Einstellungsfenster. */
import { useId } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, Info, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export function SectionTitle({
  children,
  className = ''
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <h2 className={`text-base font-semibold leading-7 text-text-primary ${className}`}>
      {children}
    </h2>
  )
}

export function SubHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <h3 className="mb-0.5 mt-7 text-sm font-semibold text-text-primary">{children}</h3>
}

/** Zeile aus Bezeichnung, Beschreibung und Bedienelement rechts. */
export function SettingsRow({
  label,
  description,
  children,
  className = ''
}: {
  label: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={`flex items-center gap-4 border-b border-border py-3.5 ${className}`}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-text-primary">{label}</div>
        {description && (
          <div className="mt-0.5 text-sm text-text-secondary [overflow-wrap:anywhere]">
            {description}
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

const NOTICE_TONES: Record<
  'warn' | 'info' | 'error',
  { box: string; icon: LucideIcon; iconColor?: string }
> = {
  warn: {
    box: 'border-warning-border bg-warning-bg text-warning-text',
    icon: TriangleAlert,
    // Ruhiges Gelb: nur das Symbol trägt die Warnfarbe, der Text bleibt neutral
    iconColor: 'text-warning'
  },
  info: { box: 'border-info-border bg-info-bg text-info-text', icon: Info },
  error: { box: 'border-error-border bg-error-bg text-error-text', icon: CircleAlert }
}

export function Notice({
  tone,
  icon,
  role,
  className = '',
  children
}: {
  tone: 'warn' | 'info' | 'error'
  icon?: LucideIcon
  role?: 'status' | 'alert'
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const Icon = icon ?? NOTICE_TONES[tone].icon
  return (
    <div
      role={role}
      className={`flex items-start gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-sm ${NOTICE_TONES[tone].box} ${className}`}
    >
      <Icon
        className={`h-[18px] w-[18px] shrink-0 ${NOTICE_TONES[tone].iconColor ?? ''}`}
        strokeWidth={1.75}
        aria-hidden
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Auswahl aus wenigen Möglichkeiten; die gewählte ist `aria-pressed`. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange
}: {
  label: string
  options: ReadonlyArray<{ id: T; label: string; icon?: LucideIcon }>
  value: T
  onChange: (value: T) => void
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex shrink-0 gap-0.5 rounded-[9px] bg-surface-2 p-0.5"
    >
      {options.map(({ id, label: text, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          onClick={() => onChange(id)}
          className={`inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
            id === value
              ? 'bg-surface-0 font-semibold text-text-primary shadow-[0_1px_2px_rgba(0,0,0,0.12)] dark:bg-surface-3'
              : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {Icon && <Icon className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
          <span className="weight-stable" data-label={text}>
            {text}
          </span>
        </button>
      ))}
    </div>
  )
}

/**
 * Aufklappbarer Abschnitt. Der Inhalt bleibt mit `hidden` im DOM; mit `lazy`
 * wird er erst beim Aufklappen gerendert.
 */
export function Disclosure({
  title,
  meta,
  open,
  onToggle,
  lazy = false,
  children
}: {
  title: string
  /** Rechts in der Zeile, z. B. die Lizenz. */
  meta?: string
  open: boolean
  onToggle: () => void
  lazy?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const bodyId = useId()
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div className="border-b border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded py-2.5 text-left text-sm font-semibold text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <Chevron className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
        <span className="min-w-0 flex-1">{title}</span>
        {meta && <span className="shrink-0 font-normal text-text-secondary">{meta}</span>}
      </button>
      <div
        id={bodyId}
        hidden={!open}
        className="space-y-2 pb-3.5 pl-[22px] pt-1 text-sm text-text-secondary"
      >
        {(open || !lazy) && children}
      </div>
    </div>
  )
}
