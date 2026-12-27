// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createConnection, createServer, type Server, type Socket } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { createCallerJudge, runIdentify, socketFd } from '../callerCheck'

// Ein nachgestelltes Prüfprogramm (node) statt therascript-mcp.

describe('callerCheck', () => {
  let dir: string
  let server: Server | null = null
  let accepted: Socket
  let client: Socket

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-id-'))
  })

  afterEach(async () => {
    client?.destroy()
    accepted?.destroy()
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
    server = null
    rmSync(dir, { recursive: true, force: true })
  })

  function program(body: string): string {
    const path = join(dir, 'helper')
    writeFileSync(path, `#!${process.execPath}\n${body}`)
    chmodSync(path, 0o755)
    return path
  }

  async function acceptedSocket(): Promise<Socket> {
    const path = join(dir, 's.sock')
    const connected = new Promise<Socket>((resolve) => {
      server = createServer({ pauseOnConnect: true }, resolve)
    })
    await new Promise<void>((resolve) => server!.listen(path, resolve))
    client = createConnection(path)
    accepted = await connected
    return accepted
  }

  it('übergibt den angenommenen Socket als fd 3 und ruft --identify auf', async () => {
    const helper = program(`
      const fs = require('fs')
      process.stdout.write(JSON.stringify({
        args: process.argv.slice(2),
        socket: fs.fstatSync(3).isSocket(),
        env: process.env.THERASCRIPT_GEHEIM ?? null
      }))
    `)
    vi.stubEnv('THERASCRIPT_GEHEIM', 'x')
    const socket = await acceptedSocket()
    client.write('noch nicht lesen\n')
    expect(await runIdentify(helper, socketFd(socket)!)).toEqual({
      args: ['--identify'],
      socket: true,
      env: null
    })
    // Die Prüfung liest nichts: die Zeile liegt noch vollständig da
    const line = await new Promise<string>((resolve) =>
      socket.once('data', (d) => resolve(d.toString())).resume()
    )
    expect(line).toBe('noch nicht lesen\n')
    vi.unstubAllEnvs()
  })

  it.each([
    ['Ausstieg mit Fehler', `process.stdout.write('{}'); process.exit(1)`, 'exit'],
    ['kein JSON', `process.stdout.write('kaputt')`, 'json'],
    [
      'zu viel Ausgabe',
      `process.stdout.write('x'.repeat(400000)); setTimeout(()=>{}, 9000)`,
      'too-large'
    ]
  ])('meldet bei %s einen Fehler', async (_name, body, error) => {
    const socket = await acceptedSocket()
    expect(await runIdentify(program(body), socketFd(socket)!)).toEqual({ error })
  })

  it('bricht ein hängendes Prüfprogramm ab', async () => {
    const socket = await acceptedSocket()
    const helper = program(`setTimeout(() => {}, 60000)`)
    expect(await runIdentify(helper, socketFd(socket)!, 100)).toEqual({ error: 'timeout' })
  })

  it('fehlendes Programm ergibt eine Ablehnung', async () => {
    const socket = await acceptedSocket()
    const judgeCaller = createCallerJudge({ helperPath: join(dir, 'fehlt') })
    expect(await judgeCaller(socket)).toEqual({ kind: 'reject', reason: 'no-report' })
  })

  it('ohne Deskriptor wird abgewiesen, ohne das Programm zu starten', async () => {
    const judgeCaller = createCallerJudge({ helperPath: join(dir, 'fehlt') })
    expect(await judgeCaller({} as Socket)).toEqual({ kind: 'reject', reason: 'no-fd' })
  })

  it('die Entwicklungs-Vorgabe ersetzt Prüfung und Urteil', async () => {
    const judgeCaller = createCallerJudge({ helperPath: 'fehlt', devClient: 'claude-desktop' })
    expect(await judgeCaller({} as Socket)).toEqual({ kind: 'client', client: 'claude-desktop' })
  })
})
