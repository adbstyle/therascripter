// VERSUCHSCODE zu Issue #268. Von der KI-Anwendung gestarteter Hintergrundprozess:
// MCP über stdin/stdout, Weitergabe an die App über einen Unix-Socket. Kein Fenster,
// keine Datenbank. Antwortet auf initialize/tools/list selbst, damit das Starten der
// KI-Anwendung die App nicht öffnet, erst ein tools/call öffnet sie.
import { app } from 'electron'
import { spawn, spawnSync } from 'child_process'
import { createConnection, type Socket } from 'net'
import { join } from 'path'
import { log, readLines, REQUEST_FLAG, SERVER_NAME, SOCKET_PATH } from './common'

type Json = Record<string, unknown>
interface Rpc {
  id?: string | number
  method?: string
  params?: Json
}

const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false }
const TOOLS = [
  {
    name: 'verbindung_anfragen',
    description:
      'Fragt in Therascript eine Verbindung an, auch erneut bei bestehender Verbindung. Die Person nimmt die Anfrage in Therascript an oder lehnt sie ab.',
    inputSchema: NO_ARGS
  },
  {
    name: 'dossiers_auflisten',
    description: 'Nennt die Dossier-IDs, die diese Verbindung lesen darf (erfundene Testdaten).',
    inputSchema: NO_ARGS
  },
  {
    name: 'dossier_lesen',
    description: 'Liest den Inhalt eines Patientendossiers (erfundene Testdaten).',
    inputSchema: {
      type: 'object',
      properties: { dossier_id: { type: 'string' } },
      required: ['dossier_id'],
      additionalProperties: false
    }
  }
]

function openApp(reason: string): void {
  log('bridge', 'app-oeffnen', { reason })
  if (process.platform === 'darwin') {
    // -n: LaunchServices hält diesen Hintergrundprozess sonst für die laufende App
    const bundle = join(app.getPath('exe'), '..', '..', '..')
    spawn('/usr/bin/open', ['-n', '-a', bundle, '--args', REQUEST_FLAG], { stdio: 'ignore' })
  } else {
    const args = app.isPackaged ? [REQUEST_FLAG] : [app.getAppPath(), '--no-sandbox', REQUEST_FLAG]
    spawn(process.execPath, args, { stdio: 'ignore', detached: true }).unref()
  }
}

function connectOnce(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(SOCKET_PATH)
    socket.once('connect', () => resolve(socket))
    socket.once('error', reject)
  })
}

async function connectApp(): Promise<Socket> {
  try {
    return await connectOnce()
  } catch {
    openApp('anfrage')
  }
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250))
    try {
      return await connectOnce()
    } catch {
      // App startet noch
    }
  }
  throw new Error('Therascript hat sich nicht geöffnet.')
}

async function callApp(request: Json): Promise<string> {
  const socket = await connectApp()
  return new Promise((resolve, reject) => {
    socket.on(
      'data',
      readLines((line) => {
        resolve((JSON.parse(line) as { text: string }).text)
        socket.end()
      })
    )
    socket.on('error', reject)
    socket.on('close', () => reject(new Error('Therascript hat die Verbindung geschlossen.')))
    socket.write(JSON.stringify(request) + '\n')
  })
}

export function startBridge(): void {
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
  let clientInfo: unknown = null
  const send = (message: Json): void => {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }

  const handle = async (line: string): Promise<void> => {
    const rpc = JSON.parse(line) as Rpc
    log('bridge', 'rpc', { method: rpc.method, name: rpc.params?.name })
    if (rpc.id === undefined) return
    switch (rpc.method) {
      case 'initialize':
        clientInfo = rpc.params?.clientInfo
        log('bridge', 'initialize', { params: rpc.params })
        return send({
          id: rpc.id,
          result: {
            protocolVersion: rpc.params?.protocolVersion ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: app.getVersion() }
          }
        })
      case 'ping':
        return send({ id: rpc.id, result: {} })
      case 'tools/list':
        return send({ id: rpc.id, result: { tools: TOOLS } })
      case 'tools/call':
        try {
          const text = await callApp({
            tool: rpc.params?.name,
            args: rpc.params?.arguments ?? {},
            clientInfo
          })
          return send({ id: rpc.id, result: { content: [{ type: 'text', text }] } })
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error)
          log('bridge', 'fehler', { text })
          return send({ id: rpc.id, result: { content: [{ type: 'text', text }], isError: true } })
        }
      default:
        return send({ id: rpc.id, error: { code: -32601, message: 'Method not found' } })
    }
  }

  process.stdin.on(
    'data',
    readLines(
      (line) => void handle(line).catch((e) => log('bridge', 'rpc-fehler', { e: String(e) }))
    )
  )
  process.stdin.on('end', () => {
    log('bridge', 'ende', { rssMB: Math.round(process.memoryUsage().rss / 1e6) })
    app.exit(0)
  })
  // Doppelklick auf die App, während nur dieser Prozess läuft
  app.on('activate', () => openApp('activate'))
  void app.whenReady().then(() => log('bridge', 'bereit', { env: Object.keys(process.env).sort() }))

  // Wer hält die Gegenseite von stdin/stdout? Nur Beobachtung, keine Prüfung.
  if (process.platform === 'darwin') {
    const helper = join(process.resourcesPath, 'bin', 'caller-identity')
    const r = spawnSync(helper, ['--stdio'], { stdio: [0, 1, 'pipe'], timeout: 10_000 })
    log('bridge', 'stdio', { info: r.stderr?.toString() })
  }
}
