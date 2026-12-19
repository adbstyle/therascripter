/**
 * Einmalige Umstellung des Standards der Spracherkennung (Cohere Transcribe 2).
 *
 * Der Zähler `asrDefaultGeneration` in den Einstellungen sagt, bis zu welcher
 * Generation die Umstellung erledigt ist. Liegt er unter
 * `ASR_DEFAULT_GENERATION`, stellt die App einmal um — nur von einem Modell in
 * `from` aus, nur wenn `to` installiert ist und nichts läuft
 * (`applyAsrDefaultSwitch` in ModelDownloadService). Neuinstallationen starten
 * auf dem aktuellen Stand und sehen keinen Hinweis. Ein Rückweg per
 * Patch-Version erhöht die Generation und dreht `from`/`to`.
 *
 * `from` umfasst beide Whisper-Modelle (ADR-011): das Hochdeutsch-Fine-Tune
 * ist auf allen gemessenen Sätzen schlechter als Cohere, eine Ausnahme dafür
 * entfällt.
 */
export const ASR_DEFAULT_GENERATION = 1

export const ASR_DEFAULT_SWITCH = {
  from: ['whisper-large-v3-turbo', 'whisper-large-v3-turbo-german'],
  to: 'cohere-transcribe-2'
} as const

/** Wird ein Slot mit diesem Modell bei der Umstellung auf `to` gesetzt? */
export function isAsrSwitchSource(id: string | null | undefined): boolean {
  return id != null && (ASR_DEFAULT_SWITCH.from as readonly string[]).includes(id)
}
