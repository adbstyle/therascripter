/**
 * Zustand einer Modellzeile in Einstellungen → Modelle (Issue #84).
 *
 * - `active`       — aktiv und auf der Platte.
 * - `installed`    — auf der Platte, nicht aktiv.
 * - `missing`      — nicht heruntergeladen.
 * - `inconsistent` — die Einstellungen halten das Modell für aktiv, die Datei
 *                    fehlt. Der Reconciler behebt das beim Start; sichtbar nur,
 *                    wenn die Datei bei laufender App gelöscht wurde.
 * - `background`   — die App lädt es selbst und gerade jetzt.
 * - `background-pending` / `background-failed` — die App lädt es selbst, wartet
 *                    aber bzw. ist vorerst gescheitert; die Statuszeile nennt
 *                    den Grund.
 */
export type ModelStatus =
  | 'active'
  | 'installed'
  | 'missing'
  | 'background'
  | 'background-pending'
  | 'background-failed'
  | 'inconsistent'

export function deriveModelStatus(entry: {
  isActive: boolean
  isInstalled: boolean
  backgroundDownload?: boolean
  backgroundState?: { status: string }
}): ModelStatus {
  if (entry.isActive && !entry.isInstalled) return 'inconsistent'
  if (entry.isActive) return 'active'
  if (entry.isInstalled) return 'installed'
  // Lädt die App selbst nach (Cohere Transcribe 2): kein «Nicht installiert»
  // ohne Knopf, das läse sich wie eine Sackgasse. «Wird geladen» nur, solange
  // wirklich geladen wird
  if (entry.backgroundDownload === true) {
    const status = entry.backgroundState?.status
    if (status === 'downloading') return 'background'
    if (status === 'failed' || status === 'retry-scheduled') return 'background-failed'
    return 'background-pending'
  }
  return 'missing'
}

/** Zusatz in der Zeile unter dem Namen; aktiv und installiert brauchen keinen. */
export const MODEL_STATUS_SUFFIX: Partial<Record<ModelStatus, string>> = {
  missing: 'Nicht installiert',
  background: 'Wird geladen',
  'background-pending': 'Noch nicht geladen',
  'background-failed': 'Noch nicht geladen',
  inconsistent: 'Aktiv, aber fehlt — wird repariert'
}

/** Pflichtmodell zuerst, sonst Katalogreihenfolge — nie nach Zustand. */
export function orderModels<T extends { isRequired: boolean }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => Number(b.isRequired) - Number(a.isRequired))
}
