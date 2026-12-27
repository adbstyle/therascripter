import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '../hooks/useTheme'
import { Segmented, SettingsRow } from './settings/SettingsUi'

const THEME_OPTIONS = [
  { id: 'light', label: 'Hell', icon: Sun },
  { id: 'system', label: 'System', icon: Monitor },
  { id: 'dark', label: 'Dunkel', icon: Moon }
] as const

export default function AppearanceSettings(): React.JSX.Element {
  const { theme, setTheme } = useTheme()

  return (
    <SettingsRow
      label="Erscheinungsbild"
      description="Bestimmt, ob TheraScript im hellen oder dunklen Modus angezeigt wird. «System» folgt der macOS-Einstellung."
    >
      <Segmented
        label="Erscheinungsbild"
        options={THEME_OPTIONS}
        value={theme}
        onChange={setTheme}
      />
    </SettingsRow>
  )
}
