import { useSyncExternalStore } from 'react'
import { settingsWindow, type SettingsWindowState } from '../stores/settingsWindow'

export function useSettingsWindow(): SettingsWindowState {
  return useSyncExternalStore(settingsWindow.subscribe, settingsWindow.get)
}
