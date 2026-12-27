import Store from 'electron-store'
import {
  ASR_DEFAULT_GENERATION,
  ASR_DEFAULT_SWITCH,
  isAsrSwitchSource
} from '../../shared/constants/asr-default'
import type { ThemePreference, ViewMode } from '../../shared/types'
import { PANEL_WIDTHS } from '../../shared/constants/panel-widths'
import type { InstalledModelVersion } from '../../shared/types/ModelUpdate'
import type { PersistedUpdate } from './AppUpdateService'
import type { WhatsNewRecord } from './WhatsNewService'
import type { ReconcileEvent } from '../../shared/types/ReconcileEvent'
import {
  getModelDefinitions,
  defaultActiveModelFor,
  isModelInstalled
} from './ModelDownloadService'
import {
  DIARIZATION_PIPELINES,
  DEFAULT_DIARIZATION_PIPELINE,
  DIARIZATION_DEFAULT_GENERATION,
  type DiarizationPipeline
} from '../../shared/validation/model-catalog-schemas'

export type { DiarizationPipeline }
export { DIARIZATION_PIPELINES, DEFAULT_DIARIZATION_PIPELINE }

export interface AppSettings {
  activeModels: {
    // null when no model is selected for the slot — optional groups (summarization)
    // ship deactivated; required groups become null only transiently when the
    // active model is missing on disk and no installed default exists, in which
    // case the FirstLaunchScreen forces re-download. The bootstrap reconciler
    // (`reconcileActiveModels`) maintains the invariant that either the slot
    // points to an installed catalog model or it is null.
    transcription: string | null
    diarization: string | null
    diarizationPipeline: DiarizationPipeline
    ner: string | null
    ocr: string
    summarization: string | null
  }
  firstLaunchDone: boolean
  consentReminderShown: boolean
  backgroundReminderShown: boolean
  modelsDownloaded: boolean
  theme: ThemePreference
  /** #290 — rechte Seitenleiste der Detailansichten eingeblendet. */
  sidePanelOpen: boolean
  /** Epic #192 — Seitenleiste der App eingeblendet (nicht schutzbedürftig). */
  sidebarOpen: boolean
  /** Gezogene Breiten der Seitenleisten in Pixeln (`shared/constants/panel-widths.ts`). */
  sidebarWidth: number
  sidePanelWidth: number
  /** Issue #203 — zuletzt gewählte Ansicht, gilt für alle Sitzungen. */
  viewMode: ViewMode
  installedModelVersions: Record<string, InstalledModelVersion>
  /** Issue #165 — automatische Updates (Download und Installation), standardmässig an. */
  autoUpdate: boolean
  /**
   * Issues #164/#167 — geladenes bzw. bereitliegendes Update aus App und
   * Modellen (validiert beim Lesen, auch im Format vor #167).
   */
  appUpdate: PersistedUpdate | null
  /** Issue #164 — nach einem Update-Neustart Fenster nicht zeigen (war versteckt). */
  startHiddenAfterUpdate: boolean
  reconcileEvents: ReconcileEvent[]
  /** Issue #151 — Neuerungen: zuletzt gelaufene Version und ob geschlossen. */
  whatsNew?: WhatsNewRecord
  /**
   * Issue #161 — war die Mikrofon-Berechtigung schon einmal erteilt?
   * Bewusst OHNE Default: electron-store schreibt Defaults beim Init in den
   * Store, die einmalige Bestands-Migration in initSettings() muss aber
   * erkennen, dass der Key noch fehlt.
   */
  microphoneWasGranted?: boolean
  /**
   * Bis zu welcher Generation die einmalige Umstellung des ASR-Standards
   * erledigt ist (`shared/constants/asr-default.ts`). Bewusst OHNE Default wie
   * `microphoneWasGranted`: die Migration unten muss «fehlt noch» erkennen.
   */
  asrDefaultGeneration?: number
  /**
   * Bis zu welcher Generation die einmalige Umstellung des Diarization-
   * Standards erledigt ist (`DIARIZATION_DEFAULT_GENERATION`). Bewusst OHNE
   * Default: die Migration in initSettings() muss «fehlt noch» erkennen.
   */
  diarizationDefaultGeneration?: number
}

const defaults: AppSettings = {
  activeModels: {
    // ADR-011: Cohere Transcribe 2 (= ASR_DEFAULT_SWITCH.to)
    transcription: 'cohere-transcribe-2',
    diarization: 'pyannote-suite',
    diarizationPipeline: DEFAULT_DIARIZATION_PIPELINE,
    ner: 'flair-ner-german-large',
    ocr: 'apple-vision',
    // Optionale Gruppen starten null. defaultActiveModelFor kann hier nicht
    // direkt aufgerufen werden, weil ModelDownloadService getSettings() importiert
    // (zirkuläre Init). Wert hardcoden + Helper konsumiert die gleiche Invariante
    // in der Migration unten.
    summarization: null
  },
  firstLaunchDone: false,
  consentReminderShown: false,
  backgroundReminderShown: false,
  modelsDownloaded: false,
  theme: 'system',
  sidePanelOpen: true,
  sidebarOpen: true,
  sidebarWidth: PANEL_WIDTHS.sidebar.default,
  sidePanelWidth: PANEL_WIDTHS.sidePanel.default,
  viewMode: 'pseudonymized',
  installedModelVersions: {},
  autoUpdate: true,
  appUpdate: null,
  startHiddenAfterUpdate: false,
  reconcileEvents: []
}

let store: Store<AppSettings> | null = null

/**
 * Inferiert die gewünschte Diarization-Pipeline aus einer alten
 * Model-ID. Unbekannte Werte werden auf den Default gesetzt.
 */
function inferPipelineFromLegacyId(legacyId: string | undefined): DiarizationPipeline {
  if (legacyId === 'pyannote-speaker-diarization-community-1') {
    return 'pyannote/speaker-diarization-community-1'
  }
  // Der alte 'pyannote-community-1' Key lud faktisch 3.1; heute bekommt er
  // wie jeder unbekannte Wert den Standard (community-1).
  return DEFAULT_DIARIZATION_PIPELINE
}

export function initSettings(): Store<AppSettings> {
  if (store) return store

  store = new Store<AppSettings>({
    name: 'settings',
    defaults
  })

  // Migration 2026-04-24 — Konsolidierung auf pyannote-suite.
  // pyannote 4.x koppelt 3.1 und community-1 durch hardcoded PLDA-Loading,
  // beide Pipelines leben daher im selben Installations-Paket; die Wahl
  // zwischen ihnen ist eine Runtime-Konfiguration (diarizationPipeline).
  // Migration deckt alle früheren Diarization-IDs + unbekannte/manipulierte
  // Werte ab. Kann nach 2-3 Releases entfernt werden.
  const active = store.get('activeModels')
  const knownDiarIds = new Set(
    getModelDefinitions()
      .filter((m) => m.group === 'diarization')
      .map((m) => m.id)
  )
  const EXPECTED_DIAR = 'pyannote-suite'

  // null is a valid post-migration state for the diarization slot (cleared by
  // the reconciler when the suite is missing on disk); only fire the legacy
  // reset for known-bad string IDs, not for null.
  if (
    active.diarization !== null &&
    (!knownDiarIds.has(active.diarization) || active.diarization !== EXPECTED_DIAR)
  ) {
    const inferredPipeline = inferPipelineFromLegacyId(active.diarization)
    console.warn(
      `[settings-migration] activeModels.diarization="${active.diarization}" → reset auf "${EXPECTED_DIAR}" (Pipeline: ${inferredPipeline})`
    )
    store.set('activeModels', {
      ...active,
      diarization: EXPECTED_DIAR,
      diarizationPipeline: inferredPipeline
    })
  }

  // Defensiv: ungültigen Pipeline-Wert auf Default zurücksetzen.
  const currentPipeline = store.get('activeModels').diarizationPipeline
  if (!DIARIZATION_PIPELINES.includes(currentPipeline as DiarizationPipeline)) {
    console.warn(
      `[settings-migration] activeModels.diarizationPipeline="${currentPipeline}" ungültig → reset auf Default`
    )
    store.set('activeModels', {
      ...store.get('activeModels'),
      diarizationPipeline: DEFAULT_DIARIZATION_PIPELINE
    })
  }

  // Einmalige Umstellung des Pipeline-Standards 3.1 → community-1. Bis v0.12.0
  // war 3.1 der Standard und electron-store hat ihn bei jedem Nutzer in den
  // Store geschrieben — ohne diese Migration bliebe der neue Standard für alle
  // Bestandsnutzer wirkungslos. Ein späteres Zurückwechseln auf 3.1 bleibt
  // bestehen (die Generation ist dann gesetzt). Kein Download nötig: beide
  // Pipelines liegen im selben pyannote-suite-Paket.
  if (store.get('diarizationDefaultGeneration') === undefined) {
    const activeModels = store.get('activeModels')
    if (activeModels.diarizationPipeline === 'pyannote/speaker-diarization-3.1') {
      console.warn(
        `[settings-migration] activeModels.diarizationPipeline="${activeModels.diarizationPipeline}" → neuer Standard "${DEFAULT_DIARIZATION_PIPELINE}"`
      )
      store.set('activeModels', {
        ...activeModels,
        diarizationPipeline: DEFAULT_DIARIZATION_PIPELINE
      })
    }
    store.set('diarizationDefaultGeneration', DIARIZATION_DEFAULT_GENERATION)
  }

  // Defensiv: unbekannte activeModels.ner-Werte (z. B. ai4privacy/gliner aus
  // einer rückgängig gemachten Multi-Backend-Iteration) auf den einzig
  // verfügbaren NER-Default zurücksetzen, damit AnonymizationService nicht
  // mit "ungültiges NER-Modell" abbricht.
  //
  // null ist ein gültiger Post-Reconciler-Zustand (Story C clears the slot
  // when the model file is missing on disk) und darf hier NICHT zurück auf
  // den Default gesetzt werden — sonst stösst jeder Boot ein neues
  // ReconcileEvent an: initSettings setzt ner = EXPECTED_NER, der gleich
  // danach laufende Reconciler räumt es wieder auf null und schreibt ein
  // pending Event. Spiegelt das Diarization-Pattern weiter oben.
  const knownNerIds = new Set(
    getModelDefinitions()
      .filter((m) => m.group === 'ner')
      .map((m) => m.id)
  )
  const EXPECTED_NER = 'flair-ner-german-large'
  const currentNer = store.get('activeModels').ner
  if (currentNer !== null && !knownNerIds.has(currentNer)) {
    console.warn(
      `[settings-migration] activeModels.ner="${currentNer}" unbekannt → reset auf "${EXPECTED_NER}"`
    )
    store.set('activeModels', {
      ...store.get('activeModels'),
      ner: EXPECTED_NER
    })
  }

  // Pre-LLM-Stores haben keinen summarization-Key (Feld kam mit dem lokalen LLM).
  // electron-store füllt nested keys nicht nach, also setzen wir den Default-Wert
  // für die optionale Gruppe (= null) explizit. Eine frühere Version dieser
  // Migration schrieb blind 'gemma-summarization' und triggerte dadurch ein
  // irreführendes Reconcile-Event ("Bisher aktiv: gemma-summarization") für User,
  // die das Modell nie heruntergeladen hatten.
  const currentSummarization = (store.get('activeModels') as { summarization?: string | null })
    .summarization
  if (typeof currentSummarization !== 'string' && currentSummarization !== null) {
    store.set('activeModels', {
      ...store.get('activeModels'),
      summarization: defaultActiveModelFor('summarization')
    })
  }

  // Issue #84 / Story C — convert the legacy '' sentinel ("deaktiviert") to null,
  // matching the new `string | null` type. The reconciler relies on null to
  // detect "no active model" without ambiguity. `ocr` and `diarizationPipeline`
  // are not user-clearable and stay non-null.
  const activeForLegacy = store.get('activeModels') as Record<string, string | null>
  const legacyEmptyKeys = ['transcription', 'diarization', 'ner', 'summarization'] as const
  let activeChanged = false
  const next = { ...activeForLegacy }
  for (const key of legacyEmptyKeys) {
    if (next[key] === '') {
      next[key] = null
      activeChanged = true
    }
  }
  if (activeChanged) {
    store.set('activeModels', next as AppSettings['activeModels'])
  }

  // Issue #84 / Story C — ensure reconcileEvents exists for stores from
  // previous app versions (electron-store does not deep-merge top-level defaults
  // into already-persisted instances).
  if (!Array.isArray(store.get('reconcileEvents'))) {
    store.set('reconcileEvents', [])
  }

  // Issue #161 — Bestandsinstallationen kennen kein «war schon erlaubt». Wer
  // schon Modelle geladen hat, gilt einmalig als «war erlaubt»: Die neue
  // Signatur (Designated Requirement) setzt die Mikrofon-Berechtigung bei
  // ihnen zurück, und der Start-Hinweis fängt das ab (Postcondition 2).
  // Frische Installationen starten mit false — sie fragt die Ersteinrichtung.
  if (store.get('microphoneWasGranted') === undefined) {
    store.set('microphoneWasGranted', store.get('modelsDownloaded') === true)
  }

  // Umstellung des ASR-Standards: Bestandsnutzer starten bei 0 — die
  // Umstellung läuft einmal, sobald das neue Modell da ist. Neuinstallationen
  // starten auf dem aktuellen Stand (kein Hinweis, sie bekommen den Standard
  // direkt). Eine abgebrochene Ersteinrichtung einer älteren Version zählt als
  // Neuinstallation: electron-store hat deren Standard (Whisper) schon beim
  // ersten Start in den Slot geschrieben, und der Standard im Code erreicht
  // einen bestehenden Store nie — ohne Korrektur lüde die Ersteinrichtung
  // Whisper UND das neue Pflichtmodell.
  // Bestand heisst auch: das Whisper im Slot liegt auf der Platte, obwohl
  // `modelsDownloaded` fehlt (Einstellungen weg, Modellordner noch da — die
  // alte Version öffnete dann ohne Ersteinrichtung). Ein Umschreiben auf
  // Cohere sperrte diese Installation hinter dem Ersteinrichtungs-Bildschirm
  // aus, bis 1.5 GB geladen sind (ADR-011: kein Aussperren).
  if (store.get('asrDefaultGeneration') === undefined) {
    const activeModels = store.get('activeModels')
    const slotted = activeModels?.transcription
    const existing =
      store.get('modelsDownloaded') === true ||
      (isAsrSwitchSource(slotted) && slotted != null && isModelInstalled(slotted))
    if (!existing) {
      if (isAsrSwitchSource(slotted)) {
        store.set('activeModels', { ...activeModels, transcription: ASR_DEFAULT_SWITCH.to })
      }
    }
    store.set('asrDefaultGeneration', existing ? 0 : ASR_DEFAULT_GENERATION)
  }

  // Issue #164 — der frühere reine Hinweis auf eine neue App-Version ist durch
  // den Update-Zustand (appUpdate, AppUpdateService) ersetzt.
  const removeKey = (store as unknown as { delete: (key: string) => void }).delete.bind(store)
  removeKey('cachedAppUpdateStatus')
  // Issue #167 — Modell-Updates laufen im gemeinsamen Update (appUpdate):
  // kein Vormerken für den Neustart mehr, und eine Version überspringen geht
  // nicht mehr — Modell-Updates lassen sich nur verschieben (AK 5).
  removeKey('pendingModelUpdates')
  removeKey('dismissedManifestVersions')

  // installedModelVersions: Altlasten-Keys (Legacy + PR-Zwischenstände) auf den neuen
  // Key umbenennen, sonst bleiben sie für immer verwaist (UpdateCheckService iteriert
  // über Manifest-IDs, nicht über installed-keys). Läuft VOR der Channel-Tag-Migration
  // weiter unten, weil die Renames untagged-Keys erwarten.
  const installed = { ...store.get('installedModelVersions') }
  const legacyInstalledKeys = [
    'pyannote-community-1',
    'pyannote-speaker-diarization-3.1',
    'pyannote-speaker-diarization-community-1'
  ]
  let installedChanged = false
  for (const legacyKey of legacyInstalledKeys) {
    if (installed[legacyKey]) {
      installed[EXPECTED_DIAR] = installed[EXPECTED_DIAR] ?? installed[legacyKey]
      delete installed[legacyKey]
      installedChanged = true
    }
  }
  if (installedChanged) {
    store.set('installedModelVersions', installed)
  }

  // Issue #84 / Story D — channel-tag migration. Pre-D installs wrote raw
  // model-id keys; tag them as `prod:` so the channel-aware adapter (see
  // InstalledVersionsStore.ts) can read them. Already-tagged keys (anything
  // containing `:`) are passed through unchanged. Idempotent.
  const installedForChannelTag = { ...store.get('installedModelVersions') }
  let channelTagChanged = false
  const tagged: Record<string, InstalledModelVersion> = {}
  for (const [key, val] of Object.entries(installedForChannelTag)) {
    if (key.includes(':')) {
      tagged[key] = val
    } else {
      tagged[`prod:${key}`] = val
      channelTagChanged = true
    }
  }
  if (channelTagChanged) {
    store.set('installedModelVersions', tagged)
  }

  return store
}

export function getSettings(): Store<AppSettings> {
  if (!store) {
    throw new Error('Settings not initialized. Call initSettings() first.')
  }
  return store
}

/** Test-only — clears the module-level singleton so a fresh initSettings() runs. */
export function _resetSettingsForTests(): void {
  store = null
}
