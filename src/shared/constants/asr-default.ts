/**
 * Einmalige Umstellung des Standards der Spracherkennung (Cohere Transcribe 2).
 *
 * Der Zähler `asrDefaultGeneration` in den Einstellungen sagt, bis zu welcher
 * Generation die Umstellung erledigt ist. Liegt er unter
 * `ASR_DEFAULT_GENERATION`, stellt die App einmal um — nur von `from` aus, nur
 * wenn `to` installiert ist und nichts läuft (`applyAsrDefaultSwitch` in
 * ModelDownloadService). Neuinstallationen starten auf dem aktuellen Stand und
 * sehen keinen Hinweis. Ein Rückweg per Patch-Version erhöht die Generation
 * und dreht `from`/`to`.
 */
export const ASR_DEFAULT_GENERATION = 1

export const ASR_DEFAULT_SWITCH = {
  from: 'whisper-large-v3-turbo',
  to: 'cohere-transcribe-2'
} as const
