// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'fs'
import { createConnection, createServer, type Server, type Socket } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  AI_GATEWAY_TEXTS,
  AI_LINE_TIMEOUT_MS,
  AiGateway,
  MAX_AI_CONNECTIONS,
  MAX_AI_LINE_BYTES,
  type AiGatewayDeps
} from '../AiGateway'
import type { Verdict } from '../judge'

const REQUEST = '{"v":1,"tool":"dossiers_auflisten","args":{}}\n'
const ALLOW: Verdict = { kind: 'client', client: 'claude-code' }

const tick = (ms = 20): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve)).then(
    () => new Promise<void>((resolve) => realSetTimeout(resolve, ms))
  )
const realSetTimeout = globalThis.setTimeout

interface Call {
  socket: Socket
  /** Alles bis zum Ende der Verbindung. */
  response: Promise<string>
  received: () => string
}

describe('AiGateway', () => {
  let dir: string
  let socketPath: string
  let gateways: AiGateway[]
  let clients: Socket[]
  let handle: ReturnType<typeof vi.fn<AiGatewayDeps['handle']>>
  let verdict: (socket: Socket) => Promise<Verdict>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-gw-'))
    socketPath = join(dir, 'run', 'mcp.sock')
    gateways = []
    clients = []
    handle = vi.fn<AiGatewayDeps['handle']>(async () => ({ text: 'Antwort', isError: false }))
    verdict = async () => ALLOW
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const client of clients) client.destroy()
    for (const gateway of gateways) gateway.stop()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function gateway(path = socketPath): AiGateway {
    const created = new AiGateway({
      socketPath: path,
      judgeCaller: (socket) => verdict(socket),
      handle: (...args) => handle(...args)
    })
    gateways.push(created)
    return created
  }

  function connect(payload?: string | Buffer): Call {
    const socket = createConnection(socketPath)
    clients.push(socket)
    let data = ''
    const response = new Promise<string>((resolve) => {
      socket.on('data', (chunk) => (data += chunk.toString()))
      socket.on('error', () => {})
      socket.on('close', () => resolve(data))
    })
    if (payload !== undefined) socket.write(payload)
    return { socket, response, received: () => data }
  }

  const reply = async (payload: string | Buffer): Promise<unknown> =>
    JSON.parse(await connect(payload).response)

  it('beantwortet eine Anfrage mit einer Zeile und schliesst', async () => {
    expect(await gateway().start()).toBe(true)
    const text = await connect(REQUEST).response
    expect(text).toBe('{"v":1,"text":"Antwort","isError":false}\n')
    expect(handle).toHaveBeenCalledWith('claude-code', 'dossiers_auflisten', {})
  })

  it('nimmt eine in Stücken gesendete Zeile an und ignoriert, was danach kommt', async () => {
    await gateway().start()
    const call = connect('{"v":1,"tool":"dossiers_')
    await tick()
    call.socket.write('auflisten","args":{}}\n{"v":1,"tool":"zweite","args":{}}\n')
    await call.response
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it('antwortet auch, wenn die Brücke ihre Seite nach der Zeile schliesst', async () => {
    handle.mockImplementation(async () => {
      await tick()
      return { text: 'spät', isError: false }
    })
    await gateway().start()
    const call = connect()
    call.socket.end(REQUEST)
    expect(await call.response).toContain('spät')
  })

  it('liest und beantwortet nichts vor dem Urteil', async () => {
    let decide!: (v: Verdict) => void
    let judged: Socket | null = null
    verdict = (socket) => {
      judged = socket
      return new Promise((resolve) => (decide = resolve))
    }
    await gateway().start()
    const call = connect(REQUEST)
    await tick(50)
    expect(judged!.isPaused()).toBe(true)
    expect(judged!.bytesRead).toBe(0)
    expect(handle).not.toHaveBeenCalled()
    expect(call.received()).toBe('')
    decide(ALLOW)
    expect(await call.response).toContain('Antwort')
  })

  it.each([
    ['abgelehnt', async (): Promise<Verdict> => ({ kind: 'reject', reason: 'no-client' })],
    [
      'bei gescheiterter Prüfung',
      async (): Promise<Verdict> => {
        throw new Error('/Users/anna')
      }
    ]
  ])('%s: neutraler Fehler, kein Werkzeug', async (_name, check) => {
    verdict = check
    await gateway().start()
    expect(await reply(REQUEST)).toEqual({
      v: 1,
      text: AI_GATEWAY_TEXTS.rejected,
      isError: true
    })
    expect(handle).not.toHaveBeenCalled()
  })

  it('meldet einer veralteten Brücke nur «stale»', async () => {
    verdict = async () => ({ kind: 'stale' })
    await gateway().start()
    expect(await reply(REQUEST)).toEqual({ v: 1, stale: true })
    expect(handle).not.toHaveBeenCalled()
  })

  it.each([
    'kein json\n',
    '\n',
    'null\n',
    '[]\n',
    '{"v":2,"tool":"x","args":{}}\n',
    '{"v":1,"tool":"x"}\n',
    '{"v":1,"tool":"x","args":[]}\n',
    '{"v":1,"tool":"x","args":{},"client":"claude-desktop"}\n',
    '{"v":1,"tool":"","args":{}}\n',
    `{"v":1,"tool":"${'x'.repeat(65)}","args":{}}\n`
  ])('weist die ungültige Anfrage %j ab', async (line) => {
    await gateway().start()
    expect(await reply(line)).toEqual({
      v: 1,
      text: AI_GATEWAY_TEXTS.invalidRequest,
      isError: true
    })
    expect(handle).not.toHaveBeenCalled()
  })

  it('verrät bei einem Fehler im Werkzeug nichts darüber', async () => {
    handle.mockRejectedValue(new Error('SQLITE: Meier Anna /Users/anna'))
    await gateway().start()
    expect(await reply(REQUEST)).toEqual({ v: 1, text: AI_GATEWAY_TEXTS.failed, isError: true })
    const logged = vi.mocked(console.error).mock.calls.flat().join(' ')
    expect(logged).not.toContain('Meier')
  })

  it('schickt keine Zeile über der Grenze', async () => {
    handle.mockResolvedValue({ text: 'x'.repeat(MAX_AI_LINE_BYTES), isError: false })
    await gateway().start()
    expect(await reply(REQUEST)).toEqual({ v: 1, text: AI_GATEWAY_TEXTS.failed, isError: true })
  })

  it('schliesst bei einer überlangen Zeile ohne Antwort', async () => {
    await gateway().start()
    const call = connect(Buffer.alloc(MAX_AI_LINE_BYTES + 1, 'a'))
    expect(await call.response).toBe('')
    expect(handle).not.toHaveBeenCalled()
  })

  it('schliesst bei Ende ohne Zeilenumbruch und bei kaputtem UTF-8', async () => {
    await gateway().start()
    const half = connect()
    half.socket.end(REQUEST.trimEnd())
    expect(await half.response).toBe('')
    const broken = connect(Buffer.from([0x7b, 0xff, 0xfe, 0x7d, 0x0a]))
    expect(await broken.response).toBe('')
    expect(handle).not.toHaveBeenCalled()
  })

  it('schliesst nach 10 s ohne vollständige Zeile, auch bei tröpfelnden Daten', async () => {
    let reading!: Socket
    verdict = async (socket) => {
      reading = socket
      return ALLOW
    }
    await gateway().start()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const call = connect('{"v":1,')
    await tick(30)
    await vi.advanceTimersByTimeAsync(AI_LINE_TIMEOUT_MS - 1)
    expect(reading.destroyed).toBe(false)
    call.socket.write('"tool":')
    await tick(30)
    await vi.advanceTimersByTimeAsync(1)
    expect(reading.destroyed).toBe(true)
    expect(await call.response).toBe('')
  })

  it('hält höchstens 16 Verbindungen gleichzeitig', async () => {
    const waiting: Array<(v: Verdict) => void> = []
    verdict = () => new Promise((resolve) => waiting.push(resolve))
    await gateway().start()
    const calls = Array.from({ length: MAX_AI_CONNECTIONS }, () => connect(REQUEST))
    await vi.waitFor(() => expect(waiting).toHaveLength(MAX_AI_CONNECTIONS))
    expect(await connect(REQUEST).response).toBe('')
    expect(waiting).toHaveLength(MAX_AI_CONNECTIONS)
    for (const decide of waiting) decide(ALLOW)
    await Promise.all(calls.map((c) => c.response))
    // Danach ist wieder Platz
    verdict = async () => ALLOW
    expect(await connect(REQUEST).response).toContain('Antwort')
  })

  it('legt Ordner und Socket nur für den Besitzer an und stellt die umask wieder her', async () => {
    const before = process.umask()
    await gateway().start()
    expect(statSync(join(dir, 'run')).mode & 0o777).toBe(0o700)
    expect(statSync(socketPath).mode & 0o777).toBe(0o600)
    expect(process.umask()).toBe(before)
  })

  it('lässt den Socket einer lebenden Instanz in Ruhe', async () => {
    const first = gateway()
    await first.start()
    const second = gateway()
    expect(await second.start()).toBe(false)
    second.stop()
    expect(existsSync(socketPath)).toBe(true)
    expect(await connect(REQUEST).response).toContain('Antwort')
  })

  it('ersetzt eine verwaiste Socket-Datei', async () => {
    await gateway().start()
    gateways[0].stop()
    // Ein abgeschossener Prozess hinterlässt seine Socket-Datei
    try {
      execFileSync(process.execPath, [
        '-e',
        `require('net').createServer().listen(${JSON.stringify(socketPath)}, () => process.kill(process.pid, 'SIGKILL'))`
      ])
    } catch {
      // durch das Signal beendet
    }
    expect(existsSync(socketPath)).toBe(true)
    expect(await gateway().start()).toBe(true)
    expect(await connect(REQUEST).response).toContain('Antwort')
  })

  it('ersetzt eine gewöhnliche Datei unter dem Socket-Pfad', async () => {
    await gateway().start()
    gateways[0].stop()
    writeFileSync(socketPath, 'alt')
    expect(await gateway().start()).toBe(true)
  })

  it('bindet nicht bei zu langem Pfad und wirft nicht', async () => {
    const long = join(dir, 'x'.repeat(120), 'mcp.sock')
    expect(await gateway(long).start()).toBe(false)
    expect(existsSync(join(dir, 'x'.repeat(120)))).toBe(false)
  })

  it('wirft nicht, wenn der Ordner nicht angelegt werden kann', async () => {
    writeFileSync(join(dir, 'run'), '')
    expect(await gateway().start()).toBe(false)
  })

  it('stop schliesst offene Verbindungen und entfernt den Socket', async () => {
    verdict = () => new Promise(() => {})
    const running = gateway()
    await running.start()
    const call = connect(REQUEST)
    await tick()
    running.stop()
    expect(await call.response).toBe('')
    await vi.waitFor(() => expect(existsSync(socketPath)).toBe(false))
    expect(await running.start()).toBe(false)
  })

  it('stop während des Starts: es wird nicht mehr gebunden', async () => {
    const running = gateway()
    const started = running.start()
    running.stop()
    expect(await started).toBe(false)
    expect(existsSync(socketPath)).toBe(false)
  })

  it('stop lässt den Socket einer anderen Instanz stehen', async () => {
    let other: Server | null = createServer()
    await gateway().start()
    gateways[0].stop()
    await new Promise<void>((resolve) => other!.listen(socketPath, resolve))
    const second = gateway()
    expect(await second.start()).toBe(false)
    second.stop()
    expect(existsSync(socketPath)).toBe(true)
    await new Promise<void>((resolve) => other!.close(() => resolve()))
    other = null
  })
})
