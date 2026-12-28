import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  Notification,
  screen,
  session,
  shell
} from 'electron'
import { join } from 'path'
import {
  initDatabase,
  getDatabase,
  closeDatabase,
  getDataDir,
  isDatabaseOpen
} from './db/connection'
import { runQuitCleanup } from './services/PendingEditsFlush'
import { flushRendererEdits } from './utils/ipc-helpers'
import { initSettings, getSettings } from './services/SettingsService'
import { initTaskQueue, getTaskQueue } from './services/TaskQueueService'
import { registerSessionHandlers } from './ipc/session-handlers'
import {
  registerRecordingHandlers,
  cleanupRecordingOnQuit,
  stopRecordingFromTray,
  recoverCrashedRecordings
} from './ipc/recording-handlers'
import { registerSettingsHandlers } from './ipc/settings-handlers'
import { registerMicrophoneHandlers } from './ipc/microphone-handlers'
import { registerFeedbackHandlers } from './ipc/feedback-handlers'
import { initToolHealth, registerToolHealthHandlers } from './ipc/tool-health-handlers'
import { registerTaskHandlers } from './ipc/task-handlers'
import { registerBlocklistHandlers } from './ipc/blocklist-handlers'
import { registerPDFHandlers } from './ipc/pdf-handlers'
import { registerReviewHandlers } from './ipc/review-handlers'
import { registerSystemHandlers } from './ipc/system-handlers'
import { registerModelDownloadHandlers } from './ipc/model-download-handlers'
import { registerModelCatalogHandlers } from './ipc/model-catalog-handlers'
import { registerModelReconcileHandlers } from './ipc/model-reconcile-handlers'
import { registerPipelineHandlers } from './ipc/pipeline-handlers'
import { initTray, getTray } from './services/TrayService'
import { initAppMenu } from './services/AppMenuService'
import { sendToRenderer } from './utils/ipc-helpers'
import { startSourceFileCleanup, stopSourceFileCleanup } from './services/SourceFileCleanupService'
import { checkFileVaultOnStartup } from './services/FileVaultService'
import { backfillAnonymizationCounts } from './services/AnonymizationCountBackfillService'
import { registerAppUpdateHandlers } from './ipc/app-update-handlers'
import { getAppUpdateService, initAppUpdateService } from './services/app-update-deps'
import {
  cleanupIncompleteUpdates,
  migrateInstalledVersions,
  checkForUpdates
} from './services/UpdateCheckService'
import {
  ensureSpotlightExclusion,
  sweepOrphanedSessionFiles,
  sweepStaleArtifactsAtStartup
} from './services/StartupCleanupService'
import { TranscriptionExecutor } from './ml/TranscriptionExecutor'
import { PyannoteSidecar } from './ml/PyannoteSidecar'
import { AlignmentService } from './ml/AlignmentService'
import { AnonymizationService } from './ml/AnonymizationService'
import { PDFExtractionExecutor } from './services/PDFExtractionExecutor'
import { VisionOCRService } from './ml/VisionOCRService'
import { LlamaSummarizer } from './ml/LlamaSummarizer'
import { SummarizationExecutor } from './ml/SummarizationExecutor'
import { SessionService } from './services/SessionService'
import {
  getActiveModelPath,
  getActiveModelId,
  getModelsDir,
  reconcileActiveModels,
  retireObsoleteModels
} from './services/ModelDownloadService'
import { registerSummaryHandlers } from './ipc/summary-handlers'
import { startToolCheck } from './services/ToolHealthService'
import {
  registerDossierAssignmentHandlers,
  registerDossierExportHandler,
  registerDossierHandlers
} from './ipc/dossier-handlers'
import { registerSpeakerHandlers } from './ipc/speaker-handlers'
import { registerSearchHandlers } from './ipc/search-handlers'
import { registerRecentHandlers } from './ipc/recent-handlers'
import { registerWhatsNewHandlers } from './ipc/whats-new-handlers'
import {
  getSearchAvailability,
  initSearchModelProvisioner,
  openSearch,
  sendSearchAvailability
} from './services/search-model-provisioner-deps'
import {
  initBackgroundModelProvisioners,
  runAsrDefaultSwitch,
  startModelProvisioners,
  stopModelProvisioners
} from './services/model-provisioners'
import { initSearchIndexService, getSearchIndexService } from './search/SearchIndexService'
import { createBeforeTaskHook, getSearchRuntime, initSearchRuntime } from './search/searchRuntime'
import { onSessionsDeleted } from './services/ChangeEvents'
import { getActiveSessionId } from './ipc/recording-handlers'
import { registerAiHandlers } from './ipc/ai-handlers'
import { registerNoteHandlers } from './ipc/note-handlers'
import { registerLiteratureHandlers } from './ipc/literature-handlers'
import { getLiteratureRuntime, initLiteratureRuntime } from './literature/literatureRuntime'
import { initNotePseudonymizationService } from './services/NotePseudonymizationService'
import { startAiGateway, stopAiGateway } from './ai/aiRuntime'

// Set in before-quit so the close-handler can distinguish "user closed window"
// (hide) from "app is shutting down" (allow destroy).
let isQuitting = false

// Issue #164 — nach einem Update-Neustart bleibt ein vorher verstecktes
// Fenster versteckt (Datenschutz: keine Sitzungstitel auf dem Bildschirm,
// während niemand davor sitzt). macOS meldet beim Start ein 'activate', das
// das Fenster sonst sofort zeigen würde.
let suppressActivateUntil = 0

function showBackgroundReminderOnce(): void {
  const settings = getSettings()
  if (settings.get('backgroundReminderShown')) return
  if (!Notification.isSupported()) return

  new Notification({
    title: 'TheraScript läuft im Hintergrund',
    body: 'Über das Symbol in der Menüleiste kannst du das Fenster wieder anzeigen oder die App beenden.',
    silent: true
  }).show()

  settings.set('backgroundReminderShown', true)
}

function createWindow(): void {
  const startHidden = getSettings().get('startHiddenAfterUpdate') === true
  if (startHidden) {
    getSettings().set('startHiddenAfterUpdate', false)
    suppressActivateUntil = Date.now() + 5_000
  }

  // Set background color based on theme to prevent white flash in dark mode
  const isDark =
    nativeTheme.themeSource === 'dark' ||
    (nativeTheme.themeSource === 'system' && nativeTheme.shouldUseDarkColors)

  // Bei jedem Start die ganze Arbeitsfläche (ohne Menüleiste und Dock) des
  // Hauptbildschirms füllen. Als Startgrösse statt maximize(): das zeigte ein
  // nach einem Update verstecktes Fenster an (#164) und liesse es sichtbar
  // nachwachsen.
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea

  const mainWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 800,
    minHeight: 600,
    title: 'TheraScript',
    show: !startHidden,
    titleBarStyle: 'hiddenInset',
    // Mittig in der 44-px-Kopfzeile: 14 pt hohe Knöpfe (build-scripts/windowStyle.js)
    trafficLightPosition: { x: 16, y: 15 },
    backgroundColor: isDark ? '#0f1117' : '#ffffff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // macOS tray-app behavior: red traffic-light hides the window instead of
  // destroying it, so the tray "Fenster anzeigen" handler can bring it back
  // and the renderer state (review editor, scroll position) survives.
  // On first hide, post a one-shot system notification so the user knows
  // the app keeps running.
  mainWindow.on('close', (event) => {
    if (isQuitting) return
    if (process.platform !== 'darwin') return
    event.preventDefault()
    mainWindow.hide()
    showBackgroundReminderOnce()
  })

  // Im Vollbild blendet macOS die Fensterknöpfe aus, die Kopfzeile rückt nach links
  mainWindow.on('enter-full-screen', () => sendToRenderer('nav:fullScreen', true))
  mainWindow.on('leave-full-screen', () => sendToRenderer('nav:fullScreen', false))

  // Block navigation away from the app (prevents file:// and external URL attacks)
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devURL = process.env['ELECTRON_RENDERER_URL'] || ''
    if (!app.isPackaged && url.startsWith(devURL)) return
    event.preventDefault()
  })

  // Block new window creation, open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // Load renderer
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function setupCSP(): void {
  const isDev = !app.isPackaged
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // Dev: 'unsafe-inline' + ws: required for Vite HMR hot-reload
    // Prod: strict lockdown per NFR-12 (connect-src 'none' = no network)
    const csp = isDev
      ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws://localhost:*;"
      : "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';"

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp]
      }
    })
  })
}

// Last-Resort-Handler: mehrere Main-Throws passieren in Event-Callbacks
// außerhalb von IPC-Invokes (Stream-finish-Handler, Recording-Writes) — ohne
// diese Handler crasht Electron kommentarlos und die DB bleibt ohne
// WAL-Checkpoint zurück.
process.on('uncaughtException', (error) => {
  console.error('[Main] Uncaught exception:', error)
  try {
    closeDatabase()
  } catch {
    // DB war ggf. nie offen
  }
  try {
    dialog.showErrorBox(
      'Unerwarteter Fehler',
      `Therascript ist auf einen unerwarteten Fehler gestoßen und wird beendet.\n\n${error.message}`
    )
  } catch {
    // Dialog kann vor app.whenReady fehlschlagen
  }
  process.exit(1)
})

process.on('unhandledRejection', (reason) => {
  // Nur loggen — eine unbehandelte Rejection ist kein Grund, die App (und
  // damit ggf. eine laufende Aufnahme) zu beenden.
  console.error('[Main] Unhandled rejection:', reason)
})

app.whenReady().then(() => {
  try {
    initDatabase()
  } catch (error) {
    dialog.showErrorBox(
      'TheraScript – Datenbankfehler',
      `Die Datenbank konnte nicht geöffnet werden.\n\n${error instanceof Error ? error.message : String(error)}`
    )
    app.quit()
    return
  }

  initSettings()

  // Sync Electron nativeTheme with saved preference
  const savedTheme = getSettings().get('theme') as string | undefined
  if (savedTheme === 'light' || savedTheme === 'dark') {
    nativeTheme.themeSource = savedTheme
  } else {
    nativeTheme.themeSource = 'system'
  }

  // Altlast des Modell-Update-Ablaufs vor #167 (models/.staging, .backup)
  cleanupIncompleteUpdates()

  // Migrate existing model installations to version tracking (one-time,
  // idempotent). Vor dem Update-Start: der trägt nach einem gelungenen
  // Update neue Modell-Fassungen ein — danach sähe die Migration einen
  // nicht leeren Stand und überginge den Altbestand.
  migrateInstalledVersions()

  // Issues #164/#167 — Update aus App und Modellen: Ergebnis eines
  // Austauschs auswerten, Reste aufräumen, ein bereitliegendes Update wieder
  // anbieten. Die Menüleiste entsteht erst später, deshalb defensiv.
  initAppUpdateService((state) => {
    try {
      getTray().setUpdateReady(state.phase === 'ready' ? { version: state.version } : null)
    } catch {
      // Tray noch nicht initialisiert — initTray liest den Zustand selbst
    }
  })

  // Delete models dropped from the catalog (e.g. Gemma 3) and clear their
  // slot BEFORE the reconciler — it would otherwise report them as missing.
  retireObsoleteModels()

  // Issue #84 / Story C — verify the invariant that every active-model slot
  // either points at an installed catalog model or is null. Heals stale slots
  // (e.g. a model the user deleted in Finder) before any executor or the
  // FirstLaunchScreen reads them. Skipped on a truly-fresh install — see
  // reconcileActiveModels().
  reconcileActiveModels()

  // Epic #192 (#209/#210) — Suchmodell bereitstellen: nach Retire/Reconcile
  // (ein ausgemustertes Suchmodell ist dann schon weg). Gestartet wird der
  // Hintergrund-Download erst nach dem Fenster, siehe unten.
  const searchModel = initSearchModelProvisioner()
  // Danach die übrigen Nachlader (Cohere Transcribe 2): das Suchmodell lädt
  // zuerst, nie zwei Downloads nebeneinander
  initBackgroundModelProvisioners()

  // Issue #202 — ein bestätigtes Löschen, das ein Absturz unterbrochen hat oder
  // das nicht alle Dateien entfernen konnte, hier abschliessen; danach Dateien
  // entfernen, deren Sitzung es nicht mehr gibt. Vor der Task-Queue und vor den
  // IPC-Handlern: keine laufende Verarbeitung, keine gerade angelegte Sitzung.
  try {
    const startupSessions = new SessionService(getDatabase())
    const finished = startupSessions.finishPendingDeletions()
    if (finished > 0) {
      console.log(`Session deletion: ${finished} interrupted deletion(s) completed`)
    }
    const swept = sweepOrphanedSessionFiles(
      getDataDir(),
      new Set(startupSessions.getAllSessionIds())
    )
    if (swept > 0) {
      console.log(`Session deletion: ${swept} file(s) of deleted sessions removed`)
    }
  } catch (error) {
    console.error('Completing interrupted session deletions failed:', error)
  }

  // Initialize task queue + crash recovery (before IPC handlers that may enqueue tasks)
  const taskQueue = initTaskQueue(getDatabase())
  const recovered = taskQueue.recoverStuckTasks()
  if (recovered > 0) {
    console.log(`Task Queue: ${recovered} stuck task(s) reset to pending`)
  }
  const orphaned = taskQueue.recoverOrphanedSessions()
  if (orphaned > 0) {
    console.log(`Task Queue: ${orphaned} orphaned session(s) marked as error`)
  }

  // Einmalige Umstellung des ASR-Standards (Cohere Transcribe 2): nach der
  // Recovery, VOR dem Start der Warteschlange — wartet noch eine Sitzung, wird
  // erst umgestellt, wenn sie fertig ist (Wiederholung jede Minute).
  runAsrDefaultSwitch()

  // Issue #168 — Werkzeuge, die macOS blockiert, erkennen und (bei erteilter
  // Programm-Freigabe) still beheben. Läuft im Hintergrund (~0.1 s, nur die
  // ~600 Programmdateien); die Oberfläche wartet nicht, nur die Verarbeitung —
  // sonst scheiterte die erste Aufgabe an einem Werkzeug, das gleich repariert
  // wird. Höchstens 10 s, danach läuft die Verarbeitung trotzdem an.
  // Epic #192: der Suchprozess wartet auf dieselbe Prüfung (kein Python-Start
  // mitten in die Quarantäne-Reparatur nach einem Update)
  // Behobene Blockade: wartende Texterkennung der Fachliteratur läuft weiter
  const toolHealth = initToolHealth(() => getLiteratureRuntime()?.processor.wake())
  const toolCheckGate = startToolCheck(toolHealth, taskQueue)

  // Fachliteratur (#278): sweeps leftovers and completes interrupted removals
  // before the IPC handlers exist; processing starts at the very end.
  const literature = initLiteratureRuntime(getDatabase(), {
    queue: taskQueue,
    isVectorPhaseRunning: () => getSearchIndexService()?.isVectorPhaseRunning() ?? false,
    ready: toolCheckGate
  })

  // Register real ML executors (replacing stubs)
  taskQueue.registerExecutor('transcription', new TranscriptionExecutor())
  taskQueue.registerExecutor('diarization', new PyannoteSidecar())
  taskQueue.registerExecutor('alignment', new AlignmentService())
  taskQueue.registerExecutor('anonymization', new AnonymizationService())
  taskQueue.registerExecutor('extraction', new PDFExtractionExecutor())
  taskQueue.registerExecutor('ocr', new VisionOCRService())

  const llamaSummarizer = new LlamaSummarizer({
    getModelPath: () => {
      const path = getActiveModelPath('summarization')
      if (path === null) {
        // The SummarizationExecutor checks isModelInstalled() before reaching
        // summarize(), so this throw is a defensive belt: it would only fire
        // on a race where the model is deleted between the gate and the
        // subprocess launch. Caught by SummarizationExecutor's try/catch and
        // logged; session reaches review with summary=NULL.
        throw new Error('Summarization-Modell ist nicht aktiv')
      }
      return path
    },
    getBinaryPath: () =>
      app.isPackaged
        ? join(process.resourcesPath, 'llama', 'bin', 'llama-cli')
        : join(app.getAppPath(), 'resources', 'llama', 'bin', 'llama-cli'),
    getAllowedModelsDir: () => join(getModelsDir(), 'summarization')
  })
  const sessionService = new SessionService(getDatabase())
  taskQueue.registerExecutor(
    'summarization',
    new SummarizationExecutor({
      llamaSummarizer,
      sessionService,
      // Both checks delegate to getActiveModelId, which returns null whenever
      // the slot is empty / unknown / file-missing — see ModelDownloadService.
      isModelInstalled: () => getActiveModelId('summarization') !== null,
      getActiveModelId: () => getActiveModelId('summarization'),
      logger: { info: (msg): void => console.log(msg), error: (msg): void => console.error(msg) }
    })
  )

  ensureSpotlightExclusion()

  registerSessionHandlers()
  registerRecordingHandlers()
  registerSettingsHandlers()
  registerTaskHandlers()
  registerBlocklistHandlers()
  registerPDFHandlers()
  registerReviewHandlers()
  registerSystemHandlers()
  registerModelDownloadHandlers()
  registerModelCatalogHandlers()
  registerModelReconcileHandlers()
  registerPipelineHandlers()
  registerAppUpdateHandlers()
  registerMicrophoneHandlers()
  registerFeedbackHandlers()
  registerToolHealthHandlers()
  registerDossierHandlers()
  registerDossierAssignmentHandlers()
  registerDossierExportHandler()
  registerSpeakerHandlers()
  registerSearchHandlers({
    get: getSearchAvailability,
    open: openSearch,
    retryModel: async () => {
      await searchModel.retryNow()
      return getSearchAvailability()
    }
  })
  registerRecentHandlers()
  registerAiHandlers()
  initNotePseudonymizationService(getDatabase(), { queue: taskQueue })
  registerNoteHandlers()
  registerLiteratureHandlers(literature)
  let settleStartup: (decisions: Promise<unknown>) => void = () => {}
  registerWhatsNewHandlers(new Promise((resolve) => (settleStartup = resolve)))
  registerSummaryHandlers({
    sessionService,
    summaries: {
      missingReason: (id) => getTaskQueue().summaryMissingReason(id),
      regenerate: (id) => getTaskQueue().regenerateSummary(id)
    }
  })

  setupCSP()
  createWindow()
  const fileVaultChecked = checkFileVaultOnStartup()

  // FS-lastige One-Shots NACH der Window-Erstellung (beide idempotent und
  // nicht paint-kritisch): der Legacy-Backfill liest potenziell jede
  // anonymisierte TipTap-Datei, der PHI-Sweep walkt das Datenverzeichnis —
  // vor createWindow() verzögerten sie den ersten Paint unbounded.
  setImmediate(() => {
    try {
      const backfilled = backfillAnonymizationCounts(getDatabase())
      if (backfilled > 0) {
        console.log(`Anonymization-count backfill: updated ${backfilled} legacy session(s)`)
      }
    } catch (error) {
      console.error('Anonymization-count backfill failed:', error)
    }
    // PHI-Hygiene: gestitchte Speech-WAVs, llama-Prompt-Dateien und verwaiste
    // writeFileAtomic-Tmp-Dateien wegräumen, die ein harter Crash hinterlassen
    // hat (das finally-Cleanup der Services lief dann nie).
    sweepStaleArtifactsAtStartup()
  })

  // Crash-Recovery für Aufnahmen: Sessions, die im 'recording'-Status hängen
  // geblieben sind (App-Crash während Aufnahme), reparieren + Dialog anbieten.
  // Fire-and-forget: darf den Startup nicht blockieren.
  const recordingsRecovered = recoverCrashedRecordings().catch((err) =>
    console.error('[Recovery] recoverCrashedRecordings fehlgeschlagen:', err)
  )
  settleStartup(Promise.allSettled([fileVaultChecked, recordingsRecovered]))

  // Initialize tray after window is created
  const tray = initTray()
  tray.onStop(() => stopRecordingFromTray())
  tray.onOpenSettings(() => sendToRenderer('nav:openSettings'))
  tray.onInstallUpdate(() => getAppUpdateService()?.requestInstall())
  const updateState = getAppUpdateService()?.getState()
  tray.setUpdateReady(updateState?.phase === 'ready' ? { version: updateState.version } : null)

  // Application Menu owns ⌘, (Einstellungen) and ⌘Q (Beenden) so the
  // shortcuts only fire while Therascript is the focused app.
  initAppMenu({
    onOpenSettings: () => {
      tray.showWindow()
      sendToRenderer('nav:openSettings')
    },
    // Epic #192 — Zurück/Vorwärts und Seitenleiste; der Renderer führt den Verlauf
    onNavCommand: (command) => sendToRenderer('nav:command', command),
    // «Suchen …» (⌘K) bei verstecktem Fenster: erst zeigen (#209)
    onShowWindow: () => tray.showWindow()
  })

  // #260 — Socket für KI-Anwendungen; erst mit Tray, denn eine neue Anfrage
  // holt das Fenster nach vorn
  startAiGateway()

  // Start task queue processing
  taskQueue.start()

  // Audio/Original-PDF 24 h nach erfolgreicher Verarbeitung löschen (beim
  // Start + alle 6 h). Sitzungen selbst bleiben bis zum manuellen Löschen (#202).
  startSourceFileCleanup()

  // Epic #192 (#209/#210/#212) — Textphase der Aufbereitung für die Suche:
  // nach Recovery und Löschabschluss, holt Ausstehendes (auch den Bestand vor
  // dem Update) im Hintergrund nach; pausiert während einer Aufnahme.
  // PR S4: Suchprozess (Worker) und Vektorspeicher. Nie gleichzeitig mit
  // NER/whisper/llama: der Hook vor jedem Task beendet den Prozess und bricht
  // die Vektorphase ab, BEVOR der Task beginnt (#209 AK 17).
  const searchRuntime = initSearchRuntime(getDatabase(), {
    isProcessingActive: () => taskQueue.hasActiveWork(),
    // Ein Event für Modell und Suchprozess (search:availabilityChanged)
    onStateChange: () => sendSearchAvailability(),
    startGate: () => toolCheckGate
  })
  const searchIndex = initSearchIndexService(getDatabase(), {
    literature: searchRuntime.literatureIndex,
    // Gestaffeltes Löschen: sind die Indexzeilen weg, schliesst die Sitzung ab
    finishDeletion: (id) => {
      new SessionService(getDatabase()).finishDeletion(id)
    },
    vectors: {
      ...searchRuntime.vectorPhaseDeps,
      onActiveChange: (active) => {
        searchRuntime.vectorPhaseDeps.onActiveChange?.(active)
        // On 8 GB text recognition waits for the vector phase. Deferred, so
        // that the run counts as ended.
        if (!active) setImmediate(() => literature.processor.wake())
      }
    }
  })
  taskQueue.setBeforeTaskHook(
    createBeforeTaskHook(searchRuntime, searchIndex, literature.processor)
  )
  // Verarbeitung beginnt/endet: sofort melden, nicht erst im nächsten Takt
  taskQueue.setActivityListener(() => {
    searchRuntime.worker.refreshState()
    literature.processor.wake()
  })
  // Gelöscht: kein Klartext der Sitzung mehr an den Suchprozess (#209 PC 1)
  onSessionsDeleted((ids) => searchIndex.noteSessionsDeleted(ids))
  searchIndex.setRecordingPause(getActiveSessionId() !== null)
  searchIndex.start()

  // Fehlt das Suchmodell (Bestand nach dem Update, gescheiterter Download in
  // der Ersteinrichtung), lädt es der Provisioner im Hintergrund nach — nicht
  // vor abgeschlossener Ersteinrichtung, die lädt es selbst (#210 AK 2/3).
  startModelProvisioners()

  // Non-blocking: check for model + app updates on startup
  checkForUpdates().catch(() => {
    /* already handled inside */
  })

  // Alle 4 Stunden: Eine korrigierte Version erreicht so auch eine App, die
  // wochenlang im Hintergrund läuft (Issue #164, PO-Entscheid).
  setInterval(
    () => {
      checkForUpdates().catch(() => {
        /* already handled inside */
      })
    },
    4 * 60 * 60 * 1000
  )

  // Jede Minute: vorgemerkte Installation nachholen, nach 10 Minuten ohne
  // Eingabe selbständig installieren (#164 AK 7)
  setInterval(() => getAppUpdateService()?.tick(), 60 * 1000)

  // Last: the text of new works is built one part at a time, behind everything
  literature.processor.start()

  app.on('activate', () => {
    if (Date.now() < suppressActivateUntil) return
    const windows = BrowserWindow.getAllWindows()
    if (windows.length === 0) {
      createWindow()
      return
    }
    // Window exists but may be hidden (red traffic-light routes through the
    // close handler that calls hide()). Re-surface it via the tray helper so
    // Dock-click behaves the same as the tray "Fenster anzeigen" entry.
    try {
      getTray().showWindow()
    } catch {
      windows[0].show()
      windows[0].focus()
    }
  })
})

app.on('window-all-closed', () => {
  // On macOS, keep app running when all windows are closed
  // (standard macOS behavior — re-open via Dock or Tray)
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Geordneter Shutdown: den laufenden ML-Subprozess abbrechen und auf das
// Settle des Executors warten, BEVOR die DB geschlossen wird. Vorher
// überlebten whisper/python/llama den App-Exit (reparented, nie gekillt)
// und der Executor schrieb nach closeDatabase() in eine geschlossene DB.
let quitCleanupDone = false
app.on('before-quit', (event) => {
  isQuitting = true
  if (quitCleanupDone) return
  event.preventDefault()
  // Vor cleanupRecordingOnQuit entscheiden: danach wäre eine laufende
  // Aufnahme nicht mehr erkennbar (#164 AK 14)
  const installPlan = getAppUpdateService()?.prepareQuitInstall() ?? null
  void (async () => {
    await runQuitCleanup({
      // Vor dem Schliessen der Datenbank und vor einem Update-Tausch: der
      // Renderer speichert ausstehende Änderungen (höchstens 3 s). Nach der
      // Deinstallation ist die Datenbank schon zu — dann nichts anfragen.
      flushRendererEdits: () => (isDatabaseOpen() ? flushRendererEdits() : Promise.resolve()),
      // #260 — keine Anfragen von KI-Anwendungen mehr; zählt nie als Arbeit
      stopAiGateway,
      cleanupRecording: cleanupRecordingOnQuit,
      // Epic #192 — keine Aufbereitung für die Suche mehr (nach dem Renderer-Flush)
      // … und ausstehendes gestaffeltes Löschen noch abschliessen (höchstens
      // 2 s, der Rest beim nächsten Start; Review S3)
      stopSearchIndex: () => {
        const index = getSearchIndexService()
        index?.finishPurgesForQuit()
        index?.stop()
      },
      stopSearchWorker: () => getSearchRuntime()?.worker.shutdown(3_000) ?? Promise.resolve(),
      stopLiterature: () => getLiteratureRuntime()?.stop() ?? Promise.resolve(),
      // Hintergrund-Download des Suchmodells abbrechen — zählt nicht als
      // Arbeit, ein Update wartet nicht darauf (#210 AK 7)
      stopModelProvisioners,
      stopSourceFileCleanup,
      shutdownTaskQueue: () => getTaskQueue().shutdown(8_000),
      destroyTray: () => getTray().destroy(),
      closeDatabase
    })
    quitCleanupDone = true
    if (installPlan) {
      // Nur Umbenennungen — die neue Version liegt schon geprüft bereit (NFR 5).
      // Danach exit statt quit: Nach dem Umbenennen des eigenen Bundles bricht
      // macOS ein reguläres Beenden ab, der Prozess liefe weiter (am echten
      // Build gemessen). Aufgeräumt ist hier schon alles.
      getAppUpdateService()?.performQuitInstall(installPlan)
      app.exit(0)
      return
    }
    app.quit()
  })()
})
