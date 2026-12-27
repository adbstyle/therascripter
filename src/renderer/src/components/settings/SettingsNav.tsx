import {
  Cpu,
  Info,
  Lock,
  MessageSquare,
  Palette,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useAiOverview } from '../../hooks/useAiOverview'
import { useAppUpdate } from '../../hooks/useAppUpdate'
import { useReconcileEvents } from '../../hooks/useReconcileEvents'
import { openSettings, type SettingsSection } from '../../stores/settingsWindow'

interface NavEntry {
  id: SettingsSection
  label: string
  icon: LucideIcon
}

const GROUPS: NavEntry[][] = [
  [
    { id: 'sperrliste', label: 'Sperrliste', icon: ShieldCheck },
    { id: 'darstellung', label: 'Darstellung', icon: Palette }
  ],
  [
    { id: 'modelle', label: 'Modelle', icon: Cpu },
    { id: 'ki', label: 'KI-Verbindungen', icon: Plug },
    { id: 'daten', label: 'Daten & Datenschutz', icon: Lock }
  ],
  [
    { id: 'updates', label: 'Updates', icon: RefreshCw },
    { id: 'neuerungen', label: 'Neuerungen', icon: Sparkles }
  ],
  [
    { id: 'feedback', label: 'Feedback', icon: MessageSquare },
    { id: 'ueber', label: 'Über', icon: Info }
  ]
]

/** Bereichsliste links im Einstellungsfenster, mit Zähler und Hinweispunkten. */
export function SettingsNav({ section }: { section: SettingsSection }): React.JSX.Element {
  const { data: ai } = useAiOverview()
  const { events } = useReconcileEvents()
  const { needsAttention } = useAppUpdate()
  const requests = ai?.requests.length ?? 0
  const dots: Partial<Record<SettingsSection, boolean>> = {
    modelle: events.length > 0,
    updates: needsAttention
  }

  return (
    <nav
      aria-label="Bereiche der Einstellungen"
      data-settings-nav=""
      className="w-[212px] shrink-0 overflow-y-auto border-r border-border bg-surface-1 px-2.5 py-3 min-[900px]:w-[224px]"
    >
      {GROUPS.map((group, index) => (
        <div
          key={group[0].id}
          className={`flex flex-col gap-0.5 py-1.5 ${index > 0 ? 'border-t border-border' : ''}`}
        >
          {group.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => openSettings(id)}
              aria-current={id === section ? 'page' : undefined}
              className={`flex h-8 w-full shrink-0 items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                id === section
                  ? 'bg-surface-3 font-semibold text-text-primary'
                  : 'text-text-secondary hover:bg-surface-2 hover:text-text-primary'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {id === 'ki' && requests > 0 && (
                <>
                  <span
                    aria-hidden
                    className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary-solid px-1 text-xs font-normal text-white"
                  >
                    {requests}
                  </span>{' '}
                  <span className="sr-only">
                    {requests === 1 ? '1 offene Anfrage' : `${requests} offene Anfragen`}
                  </span>
                </>
              )}
              {dots[id] && (
                <>
                  <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-primary" />{' '}
                  <span className="sr-only">Hinweis</span>
                </>
              )}
            </button>
          ))}
        </div>
      ))}
    </nav>
  )
}
