import type { PanelWidths } from '../constants/panel-widths'
import type { WhatsNewApi } from './WhatsNew'
import type { PendingEditsApi } from './ipc/PendingEditsApi'
import type { Session, SessionType } from './Session'
import type { Task, TaskType } from './Task'
import type { BlocklistEntry } from './NerTypes'
import type { EntityMap, PlaceholderSnapshot, PlaceholderType } from './EntityMap'
import type { ViewMode } from './ViewMode'
import type { TipTapDocument } from './TipTapDocument'
import type { AppUpdateInstallResult, AppUpdateState } from './AppUpdate'
import type { ReconcileEvent } from './ReconcileEvent'
import type { MicrophoneState, MicrophoneStatus } from './Microphone'
import type { FeedbackComposeResult } from './Feedback'
import type { FeedbackComposeInput } from '../validation/feedback-schemas'
import type { ProcessedModelsSnapshot, AudioStats } from './Provenance'
import type {
  ModelCatalogEntry,
  SlotModelGroup,
  DiarizationPipeline
} from '../validation/model-catalog-schemas'
import type { ToolHealthState } from '../tool-blocked'
import type { NavCommand, SessionsChangedData } from '../validation/change-event-schemas'
import type { DossierApi } from './ipc/DossierApi'
import type { SpeakerApi } from './ipc/SpeakerApi'
import type { SessionListItem, SetDocumentDateResult } from './Dossier'
import type { SearchApi } from './ipc/SearchApi'
import type { SearchModelState } from './Search'
import type { RecentApi } from './ipc/RecentApi'
import type { AiApi } from './ipc/AiApi'
import type { NotesApi } from './ipc/NotesApi'
import type { LiteratureApi } from './ipc/LiteratureApi'

export interface SessionApi {
  /** #205 — mit den Patientendossiers jeder Sitzung (Plaketten). */
  list(): Promise<SessionListItem[]>
  delete(sessionId: string): Promise<boolean>
  rename(sessionId: string, title: string): Promise<Session | null>
  /** #205 — Dokumentdatum eines PDFs (ISO-Tag, nicht nach heute). */
  setDocumentDate(sessionId: string, documentDate: string): Promise<SetDocumentDateResult>
  /** Epic #192 — Sitzungen geändert (gebündelt); `deletedIds` nennt gelöschte. */
  onChanged(callback: (data: SessionsChangedData) => void): () => void
}

/**
 * #206 — Zuordnung einer aus einem Patientendossier heraus gestarteten
 * Aufnahme bzw. importierten PDFs: 'none' ohne Dossier, 'failed', wenn die
 * Zuordnung scheiterte (Aufnahme bzw. Import laufen trotzdem, PC 1/2).
 */
export type DossierAssignmentOutcome = 'none' | 'assigned' | 'failed'

export interface RecordingStartOptions {
  /** #206 — Patientendossier, dem die Sitzung ab Beginn zugeordnet wird. */
  dossierId?: string
}

export interface RecordingStartResult {
  sessionId: string
  assignment: DossierAssignmentOutcome
  /** Titel der neuen Sitzung («Aufnahme 14.11.2026 10:05»). */
  title: string
  /** Zeitpunkt der Sitzung (ISO UTC); der Hinweis «nicht zugeordnet» nennt ihn (#206 AK 2). */
  createdAt: string
}

export interface ImportPdfOptions {
  /** #206 — Patientendossier, dem jedes PDF vor seiner Verarbeitung zugeordnet wird. */
  dossierId?: string
}

export interface ImportPdfResult {
  sessions: Session[]
  /** #206 AK 2 — importiert, aber dem Patientendossier nicht zugeordnet. */
  unassigned: Array<{ sessionId: string; title: string }>
  /** Nicht importiert (fehlende Datei, Kopierfehler, …), mit Grund für den USER. */
  failed: Array<{ title: string; reason: string }>
}

export interface RecordingApi {
  start(options?: RecordingStartOptions): Promise<RecordingStartResult>
  stop(sessionId: string): Promise<{ durationSeconds: number }>
  sendData(sessionId: string, samples: ArrayBuffer): void
  onDuration(callback: (data: { seconds: number }) => void): () => void
  onError(callback: (data: { message: string }) => void): () => void
  onAutoStopped(callback: () => void): () => void
}

export interface SettingsApi {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
}

export interface TaskProgressData {
  sessionId: string
  taskType: TaskType
  progress: number
}

export interface TaskStartedData {
  sessionId: string
  taskType: TaskType
  /** 1-based position in plannedSteps; 0 if task not in plannedSteps */
  stepIndex: number
  /** Length of plannedSteps; 0 if no plan was frozen */
  totalSteps: number
}

export interface TaskCompletedData {
  sessionId: string
  taskType: TaskType
}

export interface TaskErrorData {
  sessionId: string
  taskType: TaskType
  error: string
}

export interface QueuePositionsData {
  /** Map sessionId → 1-based position in queue. Sessions not queued are absent. */
  positions: Record<string, number>
}

export interface TasksApi {
  getSessionTasks(sessionId: string): Promise<Task[]>
  isProcessing(): Promise<boolean>
  retry(sessionId: string): Promise<void>
  onProgress(callback: (data: TaskProgressData) => void): () => void
  onStarted(callback: (data: TaskStartedData) => void): () => void
  onCompleted(callback: (data: TaskCompletedData) => void): () => void
  onError(callback: (data: TaskErrorData) => void): () => void
  onQueuePositions(callback: (data: QueuePositionsData) => void): () => void
}

export interface BlocklistApi {
  list(): Promise<BlocklistEntry[]>
  add(term: string, placeholderType: PlaceholderType): Promise<BlocklistEntry>
  update(id: string, term: string, placeholderType: PlaceholderType): Promise<BlocklistEntry | null>
  delete(id: string): Promise<boolean>
}

export interface ImportApi {
  pdf(filePaths: string[], options?: ImportPdfOptions): Promise<ImportPdfResult>
  showPDFDialog(): Promise<string[]>
  getPathForFile(file: File): string
}

export interface ReviewData {
  document: TipTapDocument
  entityMap: EntityMap
  sessionType: SessionType
  sessionTitle: string
  /** #205 — recording time resp. import time (ISO UTC); the PDF import date derives from it. */
  createdAt: string
  /** #205 — document date of a PDF (ISO day); null: the import date counts. */
  documentDate: string | null
  /** #203 — meaning of the tokens in `sessionTitle` when it was written. */
  titleSnapshot: PlaceholderSnapshot | null
  /**
   * Issue #84 Story I — captured at pipeline-start. NULL for sessions that
   * reached 'review' before this column was introduced; the renderer surfaces
   * the legacy hint in that case.
   */
  processedWithModels: ProcessedModelsSnapshot | null
  /**
   * Issue #84 Story I — when the session transitioned to 'review' (≈ when the
   * pipeline finished). Used as "Verarbeitet am" in the provenance panel.
   * NULL only if the row pre-dates Migration 003 which is unlikely in
   * practice; the panel falls back to omitting the timestamp.
   */
  reviewAt: string | null
  /**
   * Aggregated from `transcript.metadata.stitchMap` and the diarization JSON.
   * NULL for PDF sessions and for any audio session whose data sources are
   * completely unreadable.
   */
  audioStats: AudioStats | null
}

export interface ReviewApi {
  load(sessionId: string): Promise<ReviewData>
  save(sessionId: string, document: TipTapDocument, entityMap: EntityMap): Promise<void>
  exportClipboard(text: string): Promise<void>
  /** #246 — legt `markdown` als Datei `fileName` in die Zwischenablage (nur die Datei, kein Text). */
  exportMarkdownFile(sessionId: string, fileName: string, markdown: string): Promise<void>
}

export interface AboutInfo {
  version: string
  electronVersion: string
  osVersion: string
  chip: string
  totalMemoryGB: number
  fileVaultActive: boolean | null
  storageModelsBytes: number
  storageSessionsBytes: number
  storageLiteratureBytes: number
  dataDir: string
}

export interface SystemApi {
  aboutInfo(): Promise<AboutInfo>
  uninstall(): Promise<boolean>
  openInFinder(path: string): Promise<void>
}

export interface ModelDownloadProgress {
  currentModel: string
  currentModelLabel: string
  currentModelProgress: number
  currentModelDownloaded: number
  currentModelTotal: number
  overallDownloaded: number
  overallTotal: number
  overallPercent: number
}

export type ModelDownloadStatus =
  | { state: 'idle' }
  | { state: 'downloading'; progress: ModelDownloadProgress }
  | { state: 'extracting'; modelId: string }
  | { state: 'verifying'; modelId: string }
  | { state: 'complete' }
  | { state: 'error'; error: string; modelId: string }

export interface ModelStatusInfo {
  modelsReady: boolean
  models: Array<{ id: string; label: string; sizeBytes: number }>
}

export interface DiskSpaceInfo {
  sufficient: boolean
  availableBytes: number
  requiredBytes: number
}

export interface ModelDownloadApi {
  status(): Promise<ModelStatusInfo>
  checkDiskSpace(): Promise<DiskSpaceInfo>
  start(): Promise<void>
  onStatus(callback: (status: ModelDownloadStatus) => void): () => void
}

export interface AppUpdateApi {
  getState(): Promise<AppUpdateState>
  /** Sucht nach einer neuen Version; das Ergebnis kommt auch über onState. */
  check(): Promise<AppUpdateState>
  /** Selbst gestarteter Download (Fortschritt über onState). */
  download(): Promise<void>
  cancelDownload(): Promise<void>
  /** Installiert jetzt (App startet neu) oder merkt vor, bis nichts mehr läuft. */
  install(): Promise<AppUpdateInstallResult>
  setAutoUpdate(enabled: boolean): Promise<void>
  /** Website-Anleitung für den Weg von Hand (App kann sich nicht ersetzen). */
  openInstallGuide(): Promise<void>
  onState(callback: (state: AppUpdateState) => void): () => void
}

export interface SummaryRecord {
  title: string | null
  text: string
  modelId: string | null
  summarizedAt: string | null
  /** #203 — meaning of the tokens in title / text when they were written. */
  titleSnapshot: PlaceholderSnapshot | null
  textSnapshot: PlaceholderSnapshot | null
}

export interface SummaryApi {
  get(sessionId: string): Promise<SummaryRecord | null>
  /** Resolves with the updated record (new token snapshot, #203). */
  updateTitle(sessionId: string, title: string): Promise<SummaryRecord | null>
  updateText(sessionId: string, text: string): Promise<SummaryRecord | null>
  /** #168 — 'tool-blocked', wenn die Zusammenfassung an einem blockierten Werkzeug scheiterte. */
  missingReason(sessionId: string): Promise<'tool-blocked' | null>
  /** #168 — Zusammenfassung nachholen; false, wenn nichts zu tun ist. */
  regenerate(sessionId: string): Promise<boolean>
  /** Ein Versuch ist gescheitert — Hinweis neu laden. */
  onChanged(callback: (sessionId: string) => void): () => void
}

/** #168 — von macOS blockierte Werkzeuge. */
export interface ToolHealthApi {
  /** null in Tests/vor dem Start; in der Entwicklungsversion immer 'ok'. */
  getState(): Promise<ToolHealthState | null>
  /** Erneut prüfen (und still beheben, falls erlaubt). */
  recheck(): Promise<ToolHealthState | null>
  /** Installationsanleitung — der Weg ohne Terminal. */
  openGuide(): Promise<void>
  onState(callback: (state: ToolHealthState) => void): () => void
}

export interface MicrophoneApi {
  getState(): Promise<MicrophoneState>
  /** Fragt macOS, solange noch nichts festgelegt ist; liefert den Status danach. */
  ensureAccess(): Promise<MicrophoneStatus>
  /** «Später» beim Start-Hinweis — danach erst beim Aufnahmestart wieder fragen. */
  dismissHint(): Promise<void>
  /** Öffnet Systemeinstellungen → Datenschutz & Sicherheit → Mikrofon. */
  openSettings(): Promise<void>
}

export interface FeedbackApi {
  /** Fertige E-Mail an das E-Mail-Programm übergeben; TheraScript selbst verschickt nichts. */
  compose(input: FeedbackComposeInput): Promise<FeedbackComposeResult>
}

export interface NavApi {
  onOpenSettings(callback: () => void): () => void
  /**
   * Epic #192 — gespeicherter Zustand der Seitenleiste, vom Preload synchron
   * gelesen (wie `viewMode.initial`): kein Aufblitzen beim Start. Fallback true.
   */
  initialSidebarOpen: boolean
  /** Gemerkte Breiten der Seitenleisten, ebenso synchron gelesen. */
  initialPanelWidths: PanelWidths
  /** Epic #192 — Menü «Gehe zu» (Zurück/Vorwärts) und Seitenleiste ein-/ausblenden. */
  onCommand(callback: (command: NavCommand) => void): () => void
  /** Ist das Fenster gerade im macOS-Vollbild? Synchron gelesen, fürs erste Render. */
  isFullScreen(): boolean
  /** Wechsel in das macOS-Vollbild (true) und zurück (false). */
  onFullScreen(callback: (fullScreen: boolean) => void): () => void
}

export interface ModelCatalogApi {
  /** Nur Gruppen mit Slot — das Suchmodell zeigt eine Statuskarte (search.open). */
  list(group: SlotModelGroup): Promise<ModelCatalogEntry[]>
  listAsr(): Promise<ModelCatalogEntry[]>
  download(id: string): Promise<ModelCatalogEntry[]>
  delete(id: string): Promise<ModelCatalogEntry[]>
  setActive(group: SlotModelGroup, id: string): Promise<ModelCatalogEntry[]>
  clearActive(group: SlotModelGroup): Promise<ModelCatalogEntry[]>
  cancelDownload(): Promise<void>
  /**
   * Installierte Modelle oder aktive Auswahl haben sich im Main-Prozess
   * geändert, ohne dass die Oberfläche es auslöste (Hintergrund-Download
   * fertig, Umstellung des ASR-Standards). Liefert die Abmeldung.
   */
  onChanged(callback: () => void): () => void
  /**
   * Zustand des Nachladers eines Modells mit `backgroundDownload` (Fortschritt,
   * Wartegrund, Fehler). Liefert die Abmeldung.
   */
  onBackgroundState(callback: (payload: BackgroundModelStatePayload) => void): () => void
}

/** Inhalt von `modelCatalog:backgroundState`. */
export interface BackgroundModelStatePayload {
  id: string
  state: SearchModelState
}

export interface PipelineApi {
  getDiarization(): Promise<DiarizationPipeline>
  setDiarization(pipeline: DiarizationPipeline): Promise<DiarizationPipeline>
  listDiarization(): Promise<readonly DiarizationPipeline[]>
}

export interface ModelReconcileApi {
  /** Read all reconcile events (pending + seen). */
  getEvents(): Promise<ReconcileEvent[]>
  /** Mark every pending event as seen — call when Settings → Modelle mounts. */
  markSeen(): Promise<ReconcileEvent[]>
  /** Permanently dismiss all reconcile events — call from the "Verstanden" button. */
  dismiss(): Promise<void>
  /**
   * Main wrote new events while the window is open (e.g. the ASR default
   * switch after a background download). Returns the unsubscribe function.
   */
  onChanged(callback: () => void): () => void
}

/** #203 — globale Ansicht (pseudonymisiert / Klartext). */
export interface ViewModeApi {
  /**
   * Saved view, read synchronously while the preload runs — known before the
   * first render, so no content ever paints in the other view (AK 12).
   * Falls back to 'pseudonymized' when it cannot be determined (AK 11).
   */
  initial: ViewMode
  set(mode: ViewMode): Promise<void>
}

export interface IpcApi {
  sessions: SessionApi
  recording: RecordingApi
  settings: SettingsApi
  tasks: TasksApi
  blocklist: BlocklistApi
  import: ImportApi
  review: ReviewApi
  system: SystemApi
  modelDownload: ModelDownloadApi
  modelCatalog: ModelCatalogApi
  modelReconcile: ModelReconcileApi
  pipeline: PipelineApi
  appUpdate: AppUpdateApi
  summary: SummaryApi
  microphone: MicrophoneApi
  toolHealth: ToolHealthApi
  nav: NavApi
  feedback: FeedbackApi
  viewMode: ViewModeApi
  dossiers: DossierApi
  speakers: SpeakerApi
  search: SearchApi
  recent: RecentApi
  ai: AiApi
  /** Notizen (#265). */
  notes: NotesApi
  /** Fachliteratur (#278). */
  literature: LiteratureApi
  pendingEdits: PendingEditsApi
  whatsNew: WhatsNewApi
}
