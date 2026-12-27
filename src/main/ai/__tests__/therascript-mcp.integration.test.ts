// @vitest-environment node
import { spawn, type ChildProcess } from 'child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'fs'
import { createServer, type Server, type Socket } from 'net'
import { basename, join, resolve } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import catalog from '../../../shared/ai/tools.json'

/**
 * Das gebaute Hilfsprogramm der KI-Verbindungen (#260) gegen einen Testserver
 * statt der App. Ohne Build (`scripts/setup-mcp.sh`, nur macOS) übersprungen.
 */
const BUILT = resolve(__dirname, '../../../../resources/mcp/therascript-mcp')

type Message = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** Zerlegt einen Strom in JSON-Zeilen; `next` wartet auf die nächste. */
function jsonLines(stream: NodeJS.ReadableStream): { next: () => Promise<Message> } {
  const ready: Message[] = []
  const waiting: ((message: Message) => void)[] = []
  let pending = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    pending += chunk
    let end: number
    while ((end = pending.indexOf('\n')) >= 0) {
      // Alles auf stdout muss Protokoll sein, sonst wirft schon das Parsen
      const message = JSON.parse(pending.slice(0, end)) as Message
      pending = pending.slice(end + 1)
      const waiter = waiting.shift()
      if (waiter) waiter(message)
      else ready.push(message)
    }
  })
  return {
    next: () => {
      const message = ready.shift()
      return message ? Promise.resolve(message) : new Promise((done) => waiting.push(done))
    }
  }
}

let home: string
let program: string
const children: ChildProcess[] = []
const sockets: Socket[] = []
let server: Server | null = null

function environment(): NodeJS.ProcessEnv {
  return { HOME: home, CFFIXED_USER_HOME: home, PATH: '/usr/bin:/bin' }
}

/** Neue Datei unter demselben Pfad, wie nach einem Update. */
function installProgram(): void {
  const next = `${program}.neu`
  copyFileSync(BUILT, next)
  chmodSync(next, 0o755)
  renameSync(next, program)
}

function startBridge(): {
  child: ChildProcess
  send: (message: Message | string) => void
  next: () => Promise<Message>
  exit: Promise<number | null>
} {
  const child = spawn(program, [], { env: environment(), stdio: ['pipe', 'pipe', 'inherit'] })
  children.push(child)
  const out = jsonLines(child.stdout!)
  return {
    child,
    send: (message) =>
      child.stdin!.write(
        `${typeof message === 'string' ? message : JSON.stringify({ jsonrpc: '2.0', ...message })}\n`
      ),
    next: out.next,
    exit: new Promise((done) => child.on('exit', (code) => done(code)))
  }
}

const call = (id: number): Message => ({
  id,
  method: 'tools/call',
  params: { name: 'dossiers_auflisten', arguments: {} }
})

/** Testserver an der Stelle des App-Sockets. */
async function listen(onConnection: (socket: Socket) => void): Promise<string> {
  const folder = join(home, '.therascript', 'run')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const path = join(folder, 'mcp.sock')
  server = createServer({ pauseOnConnect: true }, (socket) => {
    sockets.push(socket)
    socket.on('error', () => undefined)
    onConnection(socket)
  })
  await new Promise<void>((done) => server!.listen(path, done))
  return path
}

/** Erste Anfragezeile einer Verbindung. */
function request(socket: Socket): Promise<Message> {
  const lines = jsonLines(socket)
  socket.resume()
  return lines.next()
}

const answer = (socket: Socket, reply: Message): void => {
  socket.end(`${JSON.stringify({ v: 1, ...reply })}\n`)
}

/** Sammelt Verbindungen, bis ein Test sie abholt. */
async function appServer(): Promise<() => Promise<Socket>> {
  const ready: Socket[] = []
  const waiting: ((socket: Socket) => void)[] = []
  await listen((socket) => {
    const waiter = waiting.shift()
    if (waiter) waiter(socket)
    else ready.push(socket)
  })
  return () => {
    const socket = ready.shift()
    return socket ? Promise.resolve(socket) : new Promise((done) => waiting.push(done))
  }
}

/** Prüfmodus wie in der App: der angenommene Socket liegt auf fd 3. */
function identify(socket: Socket | null): Promise<Message> {
  const fd = socket ? (socket as unknown as { _handle: { fd: number } })._handle.fd : 'ignore'
  const child = spawn(program, ['--identify'], {
    env: environment(),
    stdio: ['ignore', 'pipe', 'inherit', fd]
  })
  children.push(child)
  let output = ''
  child.stdout!.on('data', (chunk) => (output += chunk))
  return new Promise((done) => child.on('close', () => done(JSON.parse(output) as Message)))
}

describe.skipIf(!existsSync(BUILT))(
  'therascript-mcp (gebautes Programm)',
  { timeout: 30_000 },
  () => {
    beforeEach(() => {
      // Kurz halten: der Socket-Pfad darf höchstens 103 Bytes lang sein
      home = mkdtempSync('/tmp/tsm-')
      mkdirSync(join(home, 'bin'))
      program = join(home, 'bin', basename(BUILT))
      installProgram()
      copyFileSync(join(BUILT, '..', 'tools.json'), join(home, 'bin', 'tools.json'))
    })

    afterEach(async () => {
      for (const child of children.splice(0)) child.kill('SIGKILL')
      for (const socket of sockets.splice(0)) socket.destroy()
      const open = server
      server = null
      if (open) await new Promise((done) => open.close(done))
      rmSync(home, { recursive: true, force: true })
    })

    it('liegt mit den aktuellen Werkzeugen im Bundle-Ordner', () => {
      expect(JSON.parse(readFileSync(join(BUILT, '..', 'tools.json'), 'utf8'))).toEqual(catalog)
    })

    it('beantwortet initialize, ping und tools/list ohne die App', async () => {
      const bridge = startBridge()
      bridge.send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })
      expect((await bridge.next()).result).toEqual({
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'therascript', version: 'dev' },
        instructions: catalog.serverInstructions
      })
      bridge.send({ id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })
      expect((await bridge.next()).result.protocolVersion).toBe('2025-06-18')
      // Benachrichtigungen bleiben ohne Antwort: als Nächstes kommt die auf ping
      bridge.send({ method: 'notifications/initialized' })
      bridge.send({ id: 'drei', method: 'ping' })
      expect(await bridge.next()).toEqual({ jsonrpc: '2.0', id: 'drei', result: {} })
      bridge.send({ id: 4, method: 'tools/list' })
      expect((await bridge.next()).result).toEqual({ tools: catalog.tools })
    })

    it('meldet Protokollfehler mit dem passenden Code', async () => {
      const bridge = startBridge()
      bridge.send('{kaputt')
      expect(await bridge.next()).toMatchObject({ id: null, error: { code: -32700 } })
      bridge.send({ id: 1, method: 'resources/list' })
      expect(await bridge.next()).toMatchObject({ id: 1, error: { code: -32601 } })
      bridge.send({ id: 2, method: 'tools/call', params: { name: 'gibt_es_nicht' } })
      expect(await bridge.next()).toMatchObject({ id: 2, error: { code: -32602 } })
    })

    it('endet mit stdin, auch während ein Aufruf offen ist', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      await connection()
      bridge.child.stdin!.end()
      expect(await bridge.exit).toBe(0)
    })

    it('sagt ohne Bundle sofort, dass Therascript nicht läuft', async () => {
      const bridge = startBridge()
      bridge.send(call(1))
      const { result } = await bridge.next()
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('Therascript läuft nicht')
    })

    it('reicht den Aufruf an die App weiter und gibt ihre Antwort zurück', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      const socket = await connection()
      expect(await request(socket)).toEqual({ v: 1, tool: 'dossiers_auflisten', args: {} })
      // Länger als ein Lesepuffer, mit Umlauten und Zeilenumbrüchen
      const text = 'K7QF-2M9X: lesen und schreiben, für Müller\n'.repeat(20_000)
      answer(socket, { text, isError: false })
      expect((await bridge.next()).result).toEqual({
        content: [{ type: 'text', text }],
        isError: false
      })
    })

    it('reicht Angaben samt ganzer Zahl unverändert weiter (#261)', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      const args = { eintrag_id: 'abc', seite: 2 }
      bridge.send({
        id: 1,
        method: 'tools/call',
        params: { name: 'eintrag_lesen', arguments: args }
      })
      const socket = await connection()
      expect(await request(socket)).toEqual({ v: 1, tool: 'eintrag_lesen', args })
      answer(socket, { text: 'ok', isError: false })
      expect((await bridge.next()).id).toBe(1)
    })

    it('bittet bei einem veralteten Stand darum, nochmals zu fragen', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      const socket = await connection()
      await request(socket)
      installProgram()
      answer(socket, { stale: true })
      expect((await bridge.next()).result).toEqual({
        content: [
          { type: 'text', text: 'Therascript wurde aktualisiert. Bitte noch einmal fragen.' }
        ],
        isError: true
      })
    })

    it('nennt ohne neues Programm die andere Kopie statt «noch einmal fragen»', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      const socket = await connection()
      await request(socket)
      answer(socket, { stale: true })
      expect((await bridge.next()).result).toMatchObject({
        content: [{ type: 'text', text: expect.stringContaining('einer anderen Kopie') }],
        isError: true
      })
    })

    it('beantwortet ping, während ein Aufruf auf die App wartet', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      const socket = await connection()
      await request(socket)
      bridge.send({ id: 2, method: 'ping' })
      expect((await bridge.next()).id).toBe(2)
      answer(socket, { text: 'ok', isError: false })
      expect((await bridge.next()).id).toBe(1)
    })

    it('ersetzt sich nach einem Update durch das neue Programm, ohne Anfragen zu verlieren', async () => {
      const bridge = startBridge()
      bridge.send({ id: 1, method: 'ping' })
      await bridge.next()

      writeFileSync(
        join(home, 'bin', 'tools.json'),
        JSON.stringify({ serverInstructions: 'neu', tools: [{ name: 'neues_werkzeug' }] })
      )
      installProgram()
      bridge.send({ id: 2, method: 'tools/list' })

      expect(await bridge.next()).toEqual({
        jsonrpc: '2.0',
        method: 'notifications/tools/list_changed'
      })
      expect(await bridge.next()).toMatchObject({
        id: 2,
        result: { tools: [{ name: 'neues_werkzeug' }] }
      })
      expect(bridge.child.exitCode).toBeNull()
    })

    it('ersetzt sich erst, wenn kein Aufruf mehr offen ist', async () => {
      const connection = await appServer()
      const bridge = startBridge()
      bridge.send(call(1))
      const socket = await connection()
      await request(socket)
      installProgram()
      bridge.send({ id: 2, method: 'ping' })
      expect((await bridge.next()).id).toBe(2)
      answer(socket, { text: 'ok', isError: false })
      expect((await bridge.next()).id).toBe(1)

      bridge.send({ id: 3, method: 'ping' })
      expect((await bridge.next()).method).toBe('notifications/tools/list_changed')
      expect((await bridge.next()).id).toBe(3)
    })

    // Audit-Token und Signaturprüfung gibt es nur auf macOS
    describe.skipIf(process.platform !== 'darwin')('--identify', () => {
      it('erkennt die eigene Brücke am selben cdhash und nennt ihre Eltern', async () => {
        const connection = await appServer()
        const bridge = startBridge()
        bridge.send(call(1))
        const socket = await connection()
        const report = await identify(socket)

        expect(report.self).toMatchObject({ valid: true, anthropic: false })
        expect(report.self.cdhash).toMatch(/^[0-9a-f]{40}$/)
        expect(report.peer).toMatchObject({
          pid: bridge.child.pid,
          ppid: process.pid,
          identifier: 'therascript-mcp',
          cdhash: report.self.cdhash,
          valid: true
        })
        expect(report.chain[0]).toMatchObject({ pid: process.pid, anthropic: false })
        expect(basename(report.chain[0].path)).toContain('node')
        expect(report.chain.length).toBeLessThanOrEqual(12)
      })

      it('unterscheidet ein fremdes Programm am Socket', async () => {
        const connection = await appServer()
        const path = join(home, '.therascript', 'run', 'mcp.sock')
        const stranger = spawn(
          process.execPath,
          ['-e', 'require("net").connect(process.argv[1]); setTimeout(() => {}, 30000)', path],
          { stdio: 'ignore' }
        )
        children.push(stranger)
        const report = await identify(await connection())

        expect(report.peer.pid).toBe(stranger.pid)
        expect(report.peer.cdhash).not.toBe(report.self.cdhash)
        expect(report.peer.anthropic).toBe(false)
      })

      it('meldet einen Fehler, wenn fd 3 kein Socket ist', async () => {
        expect(await identify(null)).toEqual({ error: expect.any(String) })
      })
    })
  }
)
