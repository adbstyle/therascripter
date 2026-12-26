export interface WhatsNewState {
  /** Installierte Version. */
  version: string
  /** Seit dem letzten Versionswechsel noch nicht geschlossen. */
  autoShow: boolean
}

export interface WhatsNewApi {
  state(): Promise<WhatsNewState>
  dismiss(): Promise<void>
}
