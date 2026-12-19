/**
 * Einmalige Umstellung des ASR-Standards (Whisper → Cohere Transcribe 2,
 * ADR-011) in der Release-Prüfung: reine Teile, getestet in
 * src/shared/__tests__/release-check-asr-switch.test.ts. Die Werte gleichen
 * `ASR_DEFAULT_SWITCH` in src/shared/constants/asr-default.ts (der Test prüft es).
 *
 * Der Seed der Vorversion bekommt ein Whisper-Modell in den Slot (das aktive,
 * sonst das erste auf der Platte) und keinen Zähler `asrDefaultGeneration`. Die neue
 * Version muss dann einmal umstellen: Cohere aktiv, genau ein Hinweis
 * `default-changed`, Zähler 1, und die Testaufnahme läuft mit Cohere.
 */

export const ASR_SWITCH_SOURCES = ['whisper-large-v3-turbo', 'whisper-large-v3-turbo-german']
export const ASR_SWITCH_TARGET = 'cohere-transcribe-2'
export const ASR_SWITCH_GENERATION = 1
/** checkPath im Modellordner (der Test vergleicht mit dem Katalog). */
export const ASR_MODEL_FILES = {
  'whisper-large-v3-turbo': 'asr/ggml-large-v3-turbo-q5_0.bin',
  'whisper-large-v3-turbo-german': 'asr/ggml-large-v3-turbo-german-q5_0.bin',
  [ASR_SWITCH_TARGET]: 'asr/cohere-transcribe-2-q5_k-v1.gguf'
}

/**
 * Whisper-Modell für den Seed: das aktive, wenn es eines ist und auf der
 * Platte liegt, sonst das erste vorhandene; null, wenn keines da ist.
 */
export function pickSeedAsrModel(activeId, isOnDisk) {
  if (ASR_SWITCH_SOURCES.includes(activeId) && isOnDisk(ASR_MODEL_FILES[activeId])) return activeId
  return ASR_SWITCH_SOURCES.find((id) => isOnDisk(ASR_MODEL_FILES[id])) ?? null
}
export const ASR_SWITCH_NAME = 'Einmalige Umstellung auf Cohere Transcribe 2'
export const ASR_TRANSCRIPT_NAME = 'Testaufnahme mit Cohere Transcribe 2 transkribiert'

/** Einstellungen des Seeds vor dem Start der Vorversion: Whisper im Slot, kein Zähler. */
export function seedAsrSettings(settings, isOnDisk) {
  const seedModel = pickSeedAsrModel(settings.activeModels?.transcription, isOnDisk)
  if (!seedModel)
    throw new Error('Kein Whisper-Modell im Modellordner für den Seed (Precondition 2)')
  const next = {
    ...settings,
    activeModels: { ...settings.activeModels, transcription: seedModel }
  }
  delete next.asrDefaultGeneration
  return next
}

/** Was der Seed nach dem Lauf der Vorversion im Slot hat — Grundlage der Prüfung. */
export function asrSeedExpectation(settings) {
  return {
    transcription: settings.activeModels?.transcription ?? null,
    generation: settings.asrDefaultGeneration ?? null
  }
}

/**
 * Stand der Umstellung nach dem Start der neuen Version.
 *   - skipped: der Seed hat kein Ausgangsmodell im Slot, oder die Vorversion
 *     hat selbst schon umgestellt (ab v0.12.0 als Vorversion)
 *   - waiting: noch nicht umgestellt (Nachlader prüft, Warteschlange läuft)
 *   - fail / ok
 */
export function evaluateAsrSwitch({ seed, activeId, events, generation }) {
  if (!seed) return { state: 'skipped', detail: 'Seed ohne Angabe zum ASR-Slot' }
  if (!ASR_SWITCH_SOURCES.includes(seed.transcription)) {
    return {
      state: 'skipped',
      detail: `Seed hat ${seed.transcription ?? 'kein Modell'} im Slot, kein Ausgangsmodell`
    }
  }
  if ((seed.generation ?? 0) >= ASR_SWITCH_GENERATION) {
    return { state: 'skipped', detail: 'Die Vorversion hat selbst schon umgestellt' }
  }
  const notices = (events ?? []).filter((e) => e.reason === 'default-changed')
  if (activeId !== ASR_SWITCH_TARGET && notices.length === 0) {
    return { state: 'waiting', detail: `aktiv: ${activeId ?? 'keins'}` }
  }
  if (activeId !== ASR_SWITCH_TARGET) {
    return { state: 'fail', detail: `Hinweis da, aber aktiv ist ${activeId ?? 'keins'}` }
  }
  if (notices.length !== 1) {
    return { state: 'fail', detail: `${notices.length} Hinweise «default-changed» statt einem` }
  }
  const [notice] = notices
  if (
    notice.group !== 'asr' ||
    notice.fromModelId !== seed.transcription ||
    notice.toModelId !== ASR_SWITCH_TARGET
  ) {
    return {
      state: 'fail',
      detail: `Hinweis ${notice.group}: ${notice.fromModelId} → ${notice.toModelId}`
    }
  }
  if (generation !== ASR_SWITCH_GENERATION) {
    return { state: 'fail', detail: `asrDefaultGeneration ist ${generation ?? 'leer'} statt 1` }
  }
  return { state: 'ok', detail: `${seed.transcription} → ${ASR_SWITCH_TARGET}, ein Hinweis` }
}

/** Fehlertext oder null: das Transkript der Testaufnahme stammt von Cohere. */
export function evaluateTranscriptModel(transcript) {
  const model = transcript?.metadata?.model
  return model === ASR_SWITCH_TARGET
    ? null
    : `Transkript stammt von ${model ?? 'unbekannt'}, nicht von ${ASR_SWITCH_TARGET}`
}
