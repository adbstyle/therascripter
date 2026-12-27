/**
 * Einstellungen als Fenster über der App: Zustand der Shell, keine Seite im
 * Verlauf. Die Seite darunter bleibt gemountet (Scrollposition, Editor,
 * Entwürfe). Das Fenster ist von der Navigation unabhängig — `navigate()`
 * schliesst es nie.
 */
import { blurActiveElement } from '../navigation/navigation'
import { createValueStore } from '../utils/valueStore'

export type SettingsSection =
  | 'sperrliste'
  | 'darstellung'
  | 'modelle'
  | 'ki'
  | 'daten'
  | 'updates'
  | 'neuerungen'
  | 'feedback'
  | 'ueber'

export interface SettingsWindowState {
  open: boolean
  section: SettingsSection
}

const INITIAL: SettingsWindowState = { open: false, section: 'sperrliste' }

export const settingsWindow = createValueStore<SettingsWindowState>(INITIAL)

/** Element, das vor dem Öffnen den Fokus hatte. */
let returnFocus: Element | null = null

/**
 * Fenster öffnen bzw. den Bereich wechseln; ohne Angabe der zuletzt gezeigte
 * Bereich. Der Fokus wird dabei gelöst, damit Eingaben speichern, die das beim
 * Verlassen tun — ausser er steht in der Bereichsliste, die beim Wechsel
 * bleibt. Kein Dialog-Schutz hier — den haben ⌘, und das Tray-Menü.
 */
export function openSettings(section?: SettingsSection): void {
  const current = settingsWindow.get()
  const next = section ?? current.section
  if (current.open && next === current.section) return
  if (!current.open) returnFocus = document.activeElement
  if (!current.open || !document.activeElement?.closest('[data-settings-nav]')) {
    blurActiveElement()
  }
  settingsWindow.set({ open: true, section: next })
}

/**
 * Fenster schliessen; der Bereich bleibt gemerkt. Der Fokus geht zurück, wo er
 * vorher war — ausser die Seite darunter wechselt (`navigate`).
 */
export function closeSettings(reason?: 'navigate'): void {
  const current = settingsWindow.get()
  if (!current.open) return
  settingsWindow.set({ ...current, open: false })
  const previous = returnFocus
  returnFocus = null
  if (reason !== 'navigate' && previous instanceof HTMLElement && previous.isConnected) {
    previous.focus()
  }
}

/** Für Popover der Seite: sie schliessen sich, sobald das Fenster aufgeht. */
export function onSettingsOpened(listener: () => void): () => void {
  return settingsWindow.subscribe(({ open }) => {
    if (open) listener()
  })
}

/** Nur für Tests. */
export function _resetSettingsWindowForTests(): void {
  settingsWindow.set(INITIAL)
  returnFocus = null
}
