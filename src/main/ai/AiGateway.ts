import { chmodSync, lstatSync, mkdirSync, unlinkSync } from 'fs'
import { createConnection, createServer, type Server, type Socket } from 'net'
import { dirname } from 'path'
import { z } from 'zod'
import type { AiClientKey } from '../../shared/ai/clients'
import type { AiToolResult } from './aiTools'
import type { Verdict } from './judge'

/**
 * Unix-Socket, über den `therascript-mcp` die App erreicht (#260). Eine
 * Verbindung pro Werkzeugaufruf, je eine Zeile JSON hin und zurück. Vor dem
 * Urteil über die Gegenseite wird nichts gelesen und nichts beantwortet.
 */

export const MAX_AI_LINE_BYTES = 8 * 1024 * 1024
export const MAX_AI_CONNECTIONS = 16
/** Ab Beginn des Lesens bis zur vollständigen Zeile. */
export const AI_LINE_TIMEOUT_MS = 10_000
/** Zum Abholen der Antwort. */
export const AI_REPLY_TIMEOUT_MS = 10_000
/** `sun_path` fasst 104 Bytes samt Nullbyte; libuv würde still kürzen. */
export const MAX_SOCKET_PATH_BYTES = 103
const PROBE_TIMEOUT_MS = 1_000

export const AI_GATEWAY_TEXTS = {
  rejected:
    'Therascript konnte die anfragende KI-Anwendung nicht bestätigen. Verbinden lassen sich Claude Desktop und Claude Code.',
  invalidRequest: 'Therascript hat die Anfrage nicht verstanden.',
  failed: 'Therascript konnte die Anfrage nicht bearbeiten.'
} as const

const RequestSchema = z
  .object({
    v: z.literal(1),
    tool: z.string().min(1).max(64),
    args: z.record(z.string(), z.unknown())
  })
  .strict()

type Reply = { v: 1; text: string; isError: boolean } | { v: 1; stale: true }

export interface AiGatewayDeps {
  socketPath: string
  judgeCaller: (socket: Socket) => Promise<Verdict>
  handle: (
    client: AiClientKey,
    tool: string,
    args: Record<string, unknown>
  ) => Promise<AiToolResult>
}

/** Ohne Namen und Inhalte: bei Fehlern nur Art und Code. */
function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
  return [name, code].filter((part) => typeof part === 'string').join(' ') || 'unbekannt'
}

/** Antwortet unter dem Pfad schon jemand? Im Zweifel ja: dann fassen wir nichts an. */
function isAlive(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createConnection(socketPath)
    const finish = (alive: boolean): void => {
      clearTimeout(timer)
      probe.destroy()
      resolve(alive)
    }
    const timer = setTimeout(() => finish(true), PROBE_TIMEOUT_MS)
    probe.on('connect', () => finish(true))
    // ENOTSOCK: macOS für eine gewöhnliche Datei unter dem Pfad
    probe.on('error', (error: NodeJS.ErrnoException) =>
      finish(!['ENOENT', 'ECONNREFUSED', 'ENOTSOCK'].includes(error.code ?? ''))
    )
  })
}

function removeStaleSocket(socketPath: string): void {
  try {
    const stats = lstatSync(socketPath)
    if (stats.isSocket() || stats.isFile()) unlinkSync(socketPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Die erste Zeile; null bei Zeitablauf, Überlänge, Ende davor oder kaputtem UTF-8. */
function readLine(socket: Socket): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    const finish = (line: string | null): void => {
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('end', onEnd)
      socket.off('close', onEnd)
      resolve(line)
    }
    const onEnd = (): void => finish(null)
    const onData = (chunk: Buffer): void => {
      const end = chunk.indexOf(10)
      const part = end >= 0 ? chunk.subarray(0, end) : chunk
      size += part.length
      if (size > MAX_AI_LINE_BYTES) return finish(null)
      chunks.push(part)
      if (end < 0) return
      try {
        finish(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
      } catch {
        finish(null)
      }
    }
    const timer = setTimeout(() => finish(null), AI_LINE_TIMEOUT_MS)
    socket.on('data', onData)
    socket.on('end', onEnd)
    socket.on('close', onEnd)
    socket.resume()
  })
}

function parseRequest(line: string): z.infer<typeof RequestSchema> | null {
  try {
    const parsed = RequestSchema.safeParse(JSON.parse(line))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function send(socket: Socket, reply: Reply): void {
  if (socket.destroyed) return
  let line = `${JSON.stringify(reply)}\n`
  if (Buffer.byteLength(line) > MAX_AI_LINE_BYTES) {
    line = `${JSON.stringify({ v: 1, text: AI_GATEWAY_TEXTS.failed, isError: true })}\n`
  }
  const timer = setTimeout(() => socket.destroy(), AI_REPLY_TIMEOUT_MS)
  socket.once('close', () => clearTimeout(timer))
  socket.end(line, () => socket.destroy())
}

export class AiGateway {
  private server: Server | null = null
  private sockets = new Set<Socket>()
  private stopped = false

  constructor(private deps: AiGatewayDeps) {}

  /** false, wenn nicht gebunden wurde. Wirft nie: der App-Start hängt nicht daran. */
  async start(): Promise<boolean> {
    const { socketPath } = this.deps
    if (this.server || this.stopped) return false
    try {
      if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH_BYTES) {
        console.error('[AI] Socket-Pfad zu lang, KI-Verbindungen nicht erreichbar')
        return false
      }
      const dir = dirname(socketPath)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      chmodSync(dir, 0o700)
      if (await isAlive(socketPath)) {
        console.log('[AI] Eine andere Instanz bedient den Socket')
        return false
      }
      if (this.stopped) return false
      removeStaleSocket(socketPath)
      await this.listen(socketPath)
      if (this.stopped) return false
      chmodSync(socketPath, 0o600)
      return true
    } catch (error) {
      console.error('[AI] Socket konnte nicht geöffnet werden:', describeError(error))
      this.close()
      return false
    }
  }

  /** Beim Beenden und vor der Deinstallation; danach wird nicht mehr gebunden. */
  stop(): void {
    this.stopped = true
    this.close()
  }

  private close(): void {
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    // libuv entfernt beim Schliessen auch die Socket-Datei
    this.server?.close()
    this.server = null
  }

  private listen(socketPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer({ pauseOnConnect: true, allowHalfOpen: true }, (socket) =>
        this.onConnection(socket)
      )
      this.server = server
      server.once('error', reject)
      server.once('close', resolve)
      // Die Datei entsteht schon beim Binden, ohne Rechte für andere
      const previous = process.umask(0o077)
      try {
        server.listen(socketPath, () => {
          server.off('error', reject)
          server.on('error', (error) => console.error('[AI] Socket:', describeError(error)))
          resolve()
        })
      } finally {
        process.umask(previous)
      }
    })
  }

  private onConnection(socket: Socket): void {
    socket.on('error', () => socket.destroy())
    if (this.stopped || this.sockets.size >= MAX_AI_CONNECTIONS) {
      socket.destroy()
      return
    }
    this.sockets.add(socket)
    socket.once('close', () => this.sockets.delete(socket))
    this.serve(socket).catch((error) => {
      console.error('[AI] Verbindung fehlgeschlagen:', describeError(error))
      socket.destroy()
    })
  }

  private async serve(socket: Socket): Promise<void> {
    let verdict: Verdict
    try {
      verdict = await this.deps.judgeCaller(socket)
    } catch {
      verdict = { kind: 'reject', reason: 'check-failed' }
    }
    if (socket.destroyed) return

    const line = await readLine(socket)
    if (line === null || socket.destroyed) {
      socket.destroy()
      return
    }
    if (verdict.kind === 'stale') return send(socket, { v: 1, stale: true })
    if (verdict.kind === 'reject') {
      console.log(`[AI] Anfrage abgewiesen (${verdict.reason.slice(0, 120)})`)
      return send(socket, { v: 1, text: AI_GATEWAY_TEXTS.rejected, isError: true })
    }
    const request = parseRequest(line)
    if (!request) {
      return send(socket, { v: 1, text: AI_GATEWAY_TEXTS.invalidRequest, isError: true })
    }
    let result: AiToolResult
    try {
      result = await this.deps.handle(verdict.client, request.tool, request.args)
    } catch (error) {
      console.error('[AI] Werkzeug fehlgeschlagen:', describeError(error))
      result = { text: AI_GATEWAY_TEXTS.failed, isError: true }
    }
    send(socket, { v: 1, text: result.text, isError: result.isError })
  }
}
