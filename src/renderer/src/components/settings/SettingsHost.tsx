import { useEffect } from 'react'
import { useSettingsWindow } from '../../hooks/useSettingsWindow'
import { isOtherDialogOpen } from '../../navigation/navigation'
import { closeSearchModal, searchModalOpen } from '../../stores/searchSession'
import { openSettings, settingsWindow } from '../../stores/settingsWindow'
import { SettingsWindow } from './SettingsWindow'

/**
 * Trägt das Einstellungsfenster in der App-Shell und öffnet es über ⌘, und das
 * Tray-Menü (`nav:openSettings`). Während der Ersteinrichtung gibt es die Shell
 * nicht und damit auch keine Einstellungen.
 */
export function SettingsHost(): React.JSX.Element | null {
  const { open, section } = useSettingsWindow()

  useEffect(
    () =>
      window.api.nav.onOpenSettings(() => {
        if (searchModalOpen.get()) {
          // Schliesst mit Fokus zurück: dorthin führt später auch das Fenster
          closeSearchModal()
        } else if (!settingsWindow.get().open && isOtherDialogOpen()) {
          return
        }
        openSettings()
      }),
    []
  )

  return open ? <SettingsWindow section={section} /> : null
}
