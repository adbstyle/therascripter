import { getSettings } from './SettingsService'
import type { WhatsNewState } from '../../shared/types/WhatsNew'

export interface WhatsNewRecord {
  lastRunVersion: string
  dismissed: boolean
}

interface Store {
  get(): WhatsNewRecord | undefined
  set(record: WhatsNewRecord): void
}

const settingsStore: Store = {
  get: () => getSettings().get('whatsNew'),
  set: (record) => getSettings().set('whatsNew', record)
}

/**
 * Merkt, ob die Neuerungen seit dem letzten Versionswechsel geschlossen wurden
 * (Issue #151). Neuinstallation, Update und Downgrade sind alle ein Wechsel.
 */
export function readWhatsNewState(version: string, store: Store = settingsStore): WhatsNewState {
  const record = store.get()
  if (record?.lastRunVersion === version) return { version, autoShow: !record.dismissed }
  store.set({ lastRunVersion: version, dismissed: false })
  return { version, autoShow: true }
}

export function dismissWhatsNew(version: string, store: Store = settingsStore): void {
  store.set({ lastRunVersion: version, dismissed: true })
}
