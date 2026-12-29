import { vi } from 'vitest'
import { PANEL_WIDTHS } from '../../../shared/constants/panel-widths'
import type { IpcApi } from '../../../shared/types/IpcApi'
import type { AppUpdateState } from '../../../shared/types/AppUpdate'
import type { SessionListItem } from '../../../shared/types/Dossier'
import type {
  AiConnection,
  AiConnectionRequest,
  AiOverview
} from '../../../shared/types/AiConnection'

/**
 * Vollständiges `window.api` für Renderer-Tests (Epic #192). Jede Methode ist
 * ein `vi.fn` mit harmloser Vorgabe, jedes `on*` meldet sich an und liefert
 * eine Abmeldung. Über `emitApiEvent` lösen Tests Push-Events aus.
 *
 *   window.api = createMockApi({ sessions: { list: vi.fn().mockResolvedValue([s]) } })
 *   emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: ['s1'] })
 *
 * Spätere Bereiche (z. B. Patientendossiers) hängen hier je einen Block an.
 */
export type MockApiOverrides = {
  [K in keyof IpcApi]?: Partial<IpcApi[K]>
}

type Listener = (...args: unknown[]) => void
const registries = new WeakMap<object, Map<string, Set<Listener>>>()

export const IDLE_APP_UPDATE: AppUpdateState = {
  phase: 'idle',
  currentVersion: '0.9.0',
  version: null,
  sizeBytes: null,
  appSizeBytes: null,
  models: [],
  diskNeedBytes: null,
  progress: null,
  manualDownload: false,
  autoUpdate: true,
  installPending: false,
  message: null,
  unsupportedReason: null,
  manualVersion: null,
  checkedAt: null,
  checkFailed: false
}

export function createMockApi(overrides: MockApiOverrides = {}): IpcApi {
  const listeners = new Map<string, Set<Listener>>()
  const on = (key: string) =>
    vi.fn((callback: Listener) => {
      const set = listeners.get(key) ?? new Set<Listener>()
      set.add(callback)
      listeners.set(key, set)
      return () => {
        set.delete(callback)
      }
    })

  const defaults: IpcApi = {
    sessions: {
      list: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(true),
      rename: vi.fn().mockResolvedValue(null),
      setDocumentDate: vi.fn().mockResolvedValue({ ok: true }),
      onChanged: on('sessions.onChanged')
    },
    recording: {
      start: vi.fn().mockResolvedValue({
        sessionId: 'rec-1',
        assignment: 'none',
        title: 'Aufnahme 14.11.2026 10:05',
        createdAt: '2026-11-14T09:05:00.000Z'
      }),
      stop: vi.fn().mockResolvedValue({ durationSeconds: 0 }),
      sendData: vi.fn(),
      onDuration: on('recording.onDuration'),
      onError: on('recording.onError'),
      onAutoStopped: on('recording.onAutoStopped')
    },
    settings: {
      get: vi.fn().mockResolvedValue(undefined),
      set: vi.fn().mockResolvedValue(undefined)
    },
    tasks: {
      getSessionTasks: vi.fn().mockResolvedValue([]),
      isProcessing: vi.fn().mockResolvedValue(false),
      retry: vi.fn().mockResolvedValue(undefined),
      onProgress: on('tasks.onProgress'),
      onStarted: on('tasks.onStarted'),
      onCompleted: on('tasks.onCompleted'),
      onError: on('tasks.onError'),
      onQueuePositions: on('tasks.onQueuePositions')
    },
    blocklist: {
      list: vi.fn().mockResolvedValue([]),
      add: vi.fn(),
      update: vi.fn().mockResolvedValue(null),
      delete: vi.fn().mockResolvedValue(true)
    },
    import: {
      pdf: vi.fn().mockResolvedValue({ sessions: [], unassigned: [], failed: [] }),
      showPDFDialog: vi.fn().mockResolvedValue([]),
      getPathForFile: vi.fn().mockReturnValue('')
    },
    review: {
      load: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
      exportClipboard: vi.fn().mockResolvedValue(undefined),
      exportMarkdownFile: vi.fn().mockResolvedValue(undefined)
    },
    system: {
      aboutInfo: vi.fn().mockResolvedValue({ version: '0.10.1' }),
      uninstall: vi.fn().mockResolvedValue(false),
      openInFinder: vi.fn().mockResolvedValue(undefined)
    },
    modelDownload: {
      status: vi.fn().mockResolvedValue({ modelsReady: true, models: [] }),
      checkDiskSpace: vi
        .fn()
        .mockResolvedValue({ sufficient: true, availableBytes: 0, requiredBytes: 0 }),
      start: vi.fn().mockResolvedValue(undefined),
      onStatus: on('modelDownload.onStatus')
    },
    modelCatalog: {
      list: vi.fn().mockResolvedValue([]),
      listAsr: vi.fn().mockResolvedValue([]),
      download: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue([]),
      setActive: vi.fn().mockResolvedValue([]),
      clearActive: vi.fn().mockResolvedValue([]),
      cancelDownload: vi.fn().mockResolvedValue(undefined),
      onChanged: vi.fn(() => () => {}),
      onBackgroundState: vi.fn(() => () => {})
    },
    modelReconcile: {
      getEvents: vi.fn().mockResolvedValue([]),
      markSeen: vi.fn().mockResolvedValue([]),
      dismiss: vi.fn().mockResolvedValue(undefined),
      onChanged: vi.fn(() => () => {})
    },
    pipeline: {
      getDiarization: vi.fn().mockResolvedValue('pyannote/speaker-diarization-community-1'),
      setDiarization: vi.fn().mockResolvedValue('pyannote/speaker-diarization-community-1'),
      listDiarization: vi.fn().mockResolvedValue([])
    },
    appUpdate: {
      getState: vi.fn().mockResolvedValue(IDLE_APP_UPDATE),
      check: vi.fn().mockResolvedValue(IDLE_APP_UPDATE),
      download: vi.fn().mockResolvedValue(undefined),
      cancelDownload: vi.fn().mockResolvedValue(undefined),
      install: vi.fn(),
      setAutoUpdate: vi.fn().mockResolvedValue(undefined),
      openInstallGuide: vi.fn().mockResolvedValue(undefined),
      onState: on('appUpdate.onState')
    },
    summary: {
      get: vi.fn().mockResolvedValue(null),
      updateTitle: vi.fn().mockResolvedValue(null),
      updateText: vi.fn().mockResolvedValue(null),
      missingReason: vi.fn().mockResolvedValue(null),
      regenerate: vi.fn().mockResolvedValue(false),
      onChanged: on('summary.onChanged')
    },
    microphone: {
      getState: vi.fn().mockResolvedValue({ status: 'granted', previouslyGranted: true }),
      ensureAccess: vi.fn().mockResolvedValue('granted'),
      dismissHint: vi.fn().mockResolvedValue(undefined),
      openSettings: vi.fn().mockResolvedValue(undefined)
    },
    toolHealth: {
      getState: vi.fn().mockResolvedValue({ status: 'ok', tools: [], bundlePath: '' }),
      recheck: vi.fn().mockResolvedValue(null),
      openGuide: vi.fn().mockResolvedValue(undefined),
      onState: on('toolHealth.onState')
    },
    feedback: {
      compose: vi.fn().mockResolvedValue({ status: 'handed-over' })
    },
    nav: {
      initialSidebarOpen: true,
      initialPanelWidths: {
        sidebar: PANEL_WIDTHS.sidebar.default,
        sidePanel: PANEL_WIDTHS.sidePanel.default
      },
      onOpenSettings: on('nav.onOpenSettings'),
      onCommand: on('nav.onCommand'),
      isFullScreen: () => false,
      onFullScreen: on('nav.onFullScreen')
    },
    dossiers: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      update: vi.fn(),
      deletePreview: vi.fn().mockResolvedValue(null),
      delete: vi.fn(),
      timeline: vi.fn().mockResolvedValue([]),
      listForSession: vi.fn().mockResolvedValue([]),
      assign: vi.fn().mockResolvedValue({ ok: true }),
      unassign: vi.fn().mockResolvedValue({ ok: true }),
      exportMarkdownFile: vi.fn().mockResolvedValue(undefined),
      onChanged: on('dossiers.onChanged')
    },
    speakers: {
      people: vi.fn().mockResolvedValue([]),
      customRoles: vi.fn().mockResolvedValue([]),
      addPerson: vi.fn(),
      changeRole: vi.fn(),
      removePerson: vi.fn().mockResolvedValue({ ok: true }),
      view: vi.fn().mockResolvedValue({ dossierId: null, dossierCount: 0, speakers: {} }),
      names: vi.fn().mockResolvedValue({}),
      assign: vi.fn(),
      swap: vi.fn()
    },
    search: {
      open: vi.fn().mockResolvedValue({ model: { status: 'ready' }, semantic: 'ready' }),
      retryModel: vi.fn().mockResolvedValue({ model: { status: 'ready' }, semantic: 'ready' }),
      onAvailabilityChanged: on('search.onAvailabilityChanged'),
      query: vi.fn().mockImplementation(async (input: { requestId: number }) => ({
        requestId: input.requestId,
        dossiers: [],
        results: [],
        truncated: false,
        semantic: 'model-missing'
      })),
      recentList: vi.fn().mockResolvedValue([]),
      recentRemember: vi.fn().mockResolvedValue(undefined),
      recentClear: vi.fn().mockResolvedValue(undefined),
      semantic: vi.fn().mockImplementation(async (input: { requestId: number }) => ({
        requestId: input.requestId,
        dossiers: [],
        results: [],
        truncated: false,
        semantic: 'model-missing'
      }))
    },
    whatsNew: {
      state: vi.fn().mockResolvedValue({ version: '0.9.0', autoShow: false }),
      dismiss: vi.fn().mockResolvedValue(undefined)
    },
    recent: {
      list: vi.fn().mockResolvedValue([]),
      touch: vi.fn().mockResolvedValue(undefined),
      onChanged: on('recent.onChanged')
    },
    pendingEdits: {
      onFlushRequest: on('pendingEdits.onFlushRequest')
    },
    ai: {
      overview: vi.fn().mockResolvedValue(makeAiOverview()),
      setUp: vi.fn().mockResolvedValue({ ok: true }),
      remove: vi.fn().mockResolvedValue({ ok: true }),
      accept: vi.fn().mockResolvedValue({ ok: true, connection: makeAiConnection() }),
      decline: vi.fn().mockResolvedValue(undefined),
      rename: vi.fn().mockResolvedValue({ ok: true, connection: makeAiConnection() }),
      setRights: vi.fn().mockResolvedValue({ ok: true, connection: makeAiConnection() }),
      deleteConnection: vi.fn().mockResolvedValue(undefined),
      accessLog: vi.fn().mockResolvedValue({
        accesses: [],
        hasOlder: false,
        entries: [],
        dossiers: [],
        notes: [],
        works: []
      }),
      onChanged: on('ai.onChanged')
    },
    literature: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(null),
      text: vi.fn().mockResolvedValue(null),
      showImportDialog: vi.fn().mockResolvedValue([]),
      import: vi.fn().mockResolvedValue({ imported: [], failed: [] }),
      update: vi.fn().mockResolvedValue({ ok: false, reason: 'not-found' }),
      openOriginal: vi.fn().mockResolvedValue({ ok: true }),
      delete: vi.fn().mockResolvedValue({ ok: true }),
      retry: vi.fn().mockResolvedValue({ ok: true }),
      restartOcr: vi.fn().mockResolvedValue({ ok: true }),
      link: vi.fn().mockResolvedValue({ ok: true }),
      unlink: vi.fn().mockResolvedValue({ ok: true }),
      listForDossier: vi.fn().mockResolvedValue([]),
      listForSession: vi.fn().mockResolvedValue([]),
      onChanged: on('literature.onChanged'),
      onProgress: on('literature.onProgress')
    },
    notes: {
      list: vi.fn().mockResolvedValue([]),
      get: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue({ ok: true, rev: 2 }),
      setTitle: vi.fn().mockResolvedValue(null),
      assign: vi.fn().mockResolvedValue({ ok: true }),
      unassign: vi.fn().mockResolvedValue({ ok: true }),
      delete: vi.fn().mockResolvedValue(undefined),
      discardIfEmpty: vi.fn().mockResolvedValue(false),
      countFromSession: vi.fn().mockResolvedValue(0),
      exportMarkdownFile: vi.fn().mockResolvedValue(undefined),
      pseudonymize: vi.fn().mockResolvedValue({ ok: true }),
      cancelPseudonymize: vi.fn().mockResolvedValue(undefined),
      getPseudonymizeState: vi.fn().mockResolvedValue({ noteId: 'n1', state: 'idle', progress: 0 }),
      onPseudonymizeState: on('notes.onPseudonymizeState'),
      onChanged: on('notes.onChanged')
    },
    viewMode: {
      initial: 'pseudonymized',
      set: vi.fn().mockResolvedValue(undefined)
    }
  }

  const api = { ...defaults } as Record<string, unknown>
  for (const [area, partial] of Object.entries(overrides)) {
    api[area] = { ...(defaults as unknown as Record<string, object>)[area], ...partial }
  }
  registries.set(api, listeners)
  return api as unknown as IpcApi
}

/** Löst ein Push-Event aus, z. B. `emitApiEvent(window.api, 'nav.onCommand', 'back')`. */
export function emitApiEvent(api: IpcApi, event: string, ...args: unknown[]): void {
  const listeners = registries.get(api)?.get(event)
  if (!listeners) return
  for (const listener of [...listeners]) listener(...args)
}

/** Vollständige Sitzung mit neutralen Werten für Listen-Tests. */
export function makeSession(overrides: Partial<SessionListItem> = {}): SessionListItem {
  const now = new Date().toISOString()
  return {
    id: 'session-1',
    title: 'Sitzung 14.02.2026 14:30',
    type: 'audio',
    status: 'review',
    audioPath: null,
    transcriptPath: null,
    anonymizedPath: null,
    diarizationPath: null,
    alignedTranscriptPath: null,
    pdfPath: null,
    extractedPath: null,
    entityMap: null,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
    reviewAt: null,
    wordCount: null,
    anonymizationCount: null,
    summary: null,
    summaryModelId: null,
    summarizedAt: null,
    plannedSteps: null,
    dossiers: [],
    literature: [],
    retryCount: 0,
    pdfHasScannedPages: null,
    processedWithModels: null,
    ...overrides
  }
}

/** KI-Verbindungen (#260): ohne Anfrage und Verbindung, nichts eingerichtet. */
export function makeAiOverview(overrides: Partial<AiOverview> = {}): AiOverview {
  return {
    canSetUp: true,
    apps: [
      { client: 'claude-desktop', state: 'not-set-up' },
      { client: 'claude-code', state: 'not-set-up' }
    ],
    connections: [],
    requests: [],
    ...overrides
  }
}

export function makeAiConnection(overrides: Partial<AiConnection> = {}): AiConnection {
  return {
    id: 'c1',
    client: 'claude-desktop',
    name: 'Claude Desktop',
    rights: [],
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides
  }
}

export function makeAiRequest(overrides: Partial<AiConnectionRequest> = {}): AiConnectionRequest {
  return {
    id: 'r1',
    client: 'claude-desktop',
    requestedAt: '2026-11-20T10:00:00.000Z',
    existing: null,
    suggestedName: 'Claude Desktop',
    ...overrides
  }
}
