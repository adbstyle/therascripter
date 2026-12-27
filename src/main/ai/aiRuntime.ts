import { app } from 'electron'
import { join, resolve } from 'path'
import type Database from 'better-sqlite3'
import type { Socket } from 'net'
import { AI_CLIENT_KEYS, type AiClientKey } from '../../shared/ai/clients'
import type {
  AiAcceptResult,
  AiDossierRight,
  AiOverview,
  AiRemoveResult,
  AiRenameResult,
  AiSetRightsResult,
  AiSetUpResult
} from '../../shared/types/AiConnection'
import type { AiAccessPage } from '../../shared/types/AiAccess'
import { AiClientKeySchema } from '../../shared/validation/ai-schemas'
import { getDatabase, getDataDir } from '../db/connection'
import { AiAccessRepository } from '../db/repositories/AiAccessRepository'
import { onDossiersDeleted } from '../services/ChangeEvents'
import { checkModelsExist } from '../services/ModelDownloadService'
import { getTray } from '../services/TrayService'
import { LiteratureSearch, type AiLiteratureSearcher } from '../search/LiteratureSearch'
import { getSearchRuntime } from '../search/searchRuntime'
import { flushRendererEdits, sendToRenderer } from '../utils/ipc-helpers'
import { readAiAppState, removeFromAiApp, setUpAiApp } from './aiAppConfig'
import { AiConnectionService } from './AiConnectionService'
import { AiGateway } from './AiGateway'
import { AiLiteratureService } from './AiLiteratureService'
import { AiReadService } from './AiReadService'
import { AiRequestService } from './AiRequestService'
import { callAiTool } from './aiTools'
import { AiWriteService } from './AiWriteService'
import { createCallerJudge } from './callerCheck'
import type { Verdict } from './judge'

/** KI-Verbindungen (#260): Aufbau, Start/Stopp und was die Oberfläche auslöst. */

/** Kanal an den Renderer: Anfrage, Verbindung oder Einrichtung hat sich geändert. */
export const AI_CHANGED_CHANNEL = 'ai:changed'

export interface AiRuntimeDeps {
  db: Database.Database
  socketPath: string
  home: string
  /** Pfad von `therascript-mcp`, wie er in die KI-Anwendungen eingetragen wird. */
  helperPath: string
  canSetUp: () => boolean
  setupComplete: () => boolean
  judgeCaller: (socket: Socket) => Promise<Verdict>
  showWindow: () => void
  notifyChanged: () => void
  /** Der offene Editor speichert, bevor eine KI-Anwendung schreibt (#263). */
  flushEdits: () => Promise<unknown>
  /** Eine KI-Anwendung hat diesen Eintrag geändert (#263). */
  notifyEntryChanged: (sessionId: string) => void
  /** Suche in der Fachliteratur (#284); bei jedem Aufruf frisch gelesen. */
  literatureSearcher: () => AiLiteratureSearcher
}

export class AiRuntime {
  private connections: AiConnectionService
  private requests: AiRequestService
  private gateway: AiGateway
  private reader: AiReadService
  private writer: AiWriteService
  private literature: AiLiteratureService
  private accesses: AiAccessRepository

  constructor(private deps: AiRuntimeDeps) {
    this.connections = new AiConnectionService(deps.db)
    this.reader = new AiReadService(deps.db)
    this.accesses = new AiAccessRepository(deps.db)
    this.writer = new AiWriteService(deps.db, this.reader, deps.notifyEntryChanged)
    this.literature = new AiLiteratureService(deps.db, deps.literatureSearcher)
    this.requests = new AiRequestService(() => {
      // Nur Anfragen holen das Fenster nach vorn, nie ein Zugriff mit Verbindung
      deps.showWindow()
      deps.notifyChanged()
    })
    this.gateway = new AiGateway({
      socketPath: deps.socketPath,
      judgeCaller: deps.judgeCaller,
      handle: (client, tool, args) =>
        callAiTool(
          {
            client,
            setupComplete: deps.setupComplete,
            connections: this.connections,
            requests: this.requests,
            reader: this.reader,
            writer: this.writer,
            literature: this.literature,
            accesses: this.accesses,
            flushEdits: deps.flushEdits
          },
          tool,
          args
        )
    })
  }

  start(): Promise<boolean> {
    return this.gateway.start()
  }

  stop(): void {
    this.gateway.stop()
    this.requests.clear()
  }

  overview(): AiOverview {
    const { home, helperPath } = this.deps
    return {
      canSetUp: this.deps.canSetUp(),
      apps: AI_CLIENT_KEYS.map((client) => ({
        client,
        state: readAiAppState(client, home, helperPath)
      })),
      connections: this.connections.list(),
      requests: this.requests.list().map(({ id, client, requestedAt }) => ({
        id,
        client,
        requestedAt,
        existing: this.connections.findByClient(client),
        suggestedName: this.connections.suggestName(client)
      }))
    }
  }

  setUp(client: AiClientKey): AiSetUpResult {
    if (!this.deps.canSetUp()) return { ok: false, reason: 'not-in-applications' }
    const result = setUpAiApp(client, this.deps.home, this.deps.helperPath)
    this.deps.notifyChanged()
    return result
  }

  /**
   * Erst der Eintrag, dann die Verbindung (#260 PC 8): gelingt das Schreiben
   * nicht, bleibt beides bestehen.
   */
  remove(client: AiClientKey, confirmed: boolean): AiRemoveResult {
    if (!confirmed && this.connections.findByClient(client)) {
      return { ok: false, reason: 'has-connection' }
    }
    const result = removeFromAiApp(client, this.deps.home)
    if (!result.ok) return result
    this.connections.remove(client)
    this.requests.withdraw(client)
    this.deps.notifyChanged()
    return { ok: true }
  }

  accept(requestId: string, name: string, rights: AiDossierRight[]): AiAcceptResult {
    const request = this.requests.find(requestId)
    if (!request) return { ok: false, reason: 'request-gone' }
    const result = this.connections.accept(request.client, name, rights)
    if (result.ok) {
      this.requests.settle(requestId, 'accepted')
      this.deps.notifyChanged()
    }
    return result
  }

  decline(requestId: string): void {
    if (this.requests.settle(requestId, 'declined')) this.deps.notifyChanged()
  }

  rename(connectionId: string, name: string): AiRenameResult {
    const result = this.connections.rename(connectionId, name)
    if (result.ok) this.deps.notifyChanged()
    return result
  }

  setRights(connectionId: string, rights: AiDossierRight[]): AiSetRightsResult {
    const result = this.connections.setRights(connectionId, rights)
    if (result.ok) this.deps.notifyChanged()
    return result
  }

  /** Zugriffsprotokoll für die Oberfläche (#266); unbekannte Verbindung: leere Seite. */
  accessLog(connectionId: string, before: number | null): AiAccessPage {
    return this.accesses.page(connectionId, before)
  }

  /**
   * Löscht die Verbindung und ihre offene Anfrage; die Einstellungsdatei der
   * KI-Anwendung bleibt unberührt (#240 AK 5). Die ID und nicht die
   * KI-Anwendung: ein später Klick trifft keine danach angelegte Verbindung.
   */
  deleteConnection(connectionId: string): void {
    const connection = this.connections.find(connectionId)
    if (connection) {
      this.connections.remove(connection.client)
      this.requests.withdraw(connection.client)
    }
    this.deps.notifyChanged()
  }
}

/** Nur unterhalb eines Programme-Ordners bleibt der eingetragene Pfad gültig (#260 AK 14). */
export function isInApplicationsFolder(resourcesPath: string, home: string): boolean {
  const bundle = resolve(resourcesPath, '..', '..')
  return ['/Applications', join(home, 'Applications')].some((dir) => bundle.startsWith(`${dir}/`))
}

function electronDeps(): AiRuntimeDeps {
  const home = app.getPath('home')
  const helperPath = join(
    app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'),
    'mcp',
    'therascript-mcp'
  )
  // In der Entwicklung fehlt die echte Signatur
  const devClient = app.isPackaged
    ? null
    : (AiClientKeySchema.safeParse(process.env['THERASCRIPT_DEV_AI_CLIENT']).data ?? null)
  return {
    db: getDatabase(),
    socketPath: join(getDataDir(), 'run', 'mcp.sock'),
    home,
    helperPath,
    canSetUp: () => !app.isPackaged || isInApplicationsFolder(process.resourcesPath, home),
    setupComplete: checkModelsExist,
    judgeCaller: createCallerJudge({ helperPath, devClient }),
    showWindow: () => {
      try {
        getTray().showWindow()
      } catch {
        // noch kein Tray — das Fenster entsteht gerade
      }
    },
    notifyChanged: () => {
      try {
        sendToRenderer(AI_CHANGED_CHANNEL, null)
      } catch {
        // kein Fenster
      }
    },
    flushEdits: flushRendererEdits,
    notifyEntryChanged: (sessionId) => {
      try {
        sendToRenderer('summary:changed', { sessionId })
      } catch {
        // kein Fenster
      }
    },
    // Lazy: die KI-Verbindungen starten vor der Suche
    literatureSearcher: () => {
      const search = getSearchRuntime()
      return new LiteratureSearch({
        db: getDatabase(),
        semantic: search ? { ...search.semanticDeps, store: search.literatureStore } : null
      })
    }
  }
}

let runtime: AiRuntime | null = null

export function getAiRuntime(): AiRuntime {
  if (!runtime) {
    const deps = electronDeps()
    runtime = new AiRuntime(deps)
    // Gelöschte Dossiers nehmen ihre Rechte mit (Cascade)
    onDossiersDeleted(() => deps.notifyChanged())
  }
  return runtime
}

/** Nach dem Start des Trays; ein Fehler stört den App-Start nie. */
export function startAiGateway(): void {
  try {
    void getAiRuntime().start()
  } catch (error) {
    console.error('[AI] KI-Verbindungen nicht gestartet:', error)
  }
}

/** Beenden und Deinstallation: offene Verbindungen und Anfragen verwerfen. */
export function stopAiGateway(): void {
  runtime?.stop()
}
