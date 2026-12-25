// VERSUCHSCODE zu Issue #268, nicht für main. Alles liegt unter ROOT, nie in ~/.therascript.
import { appendFileSync, mkdirSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

export const BRIDGE_FLAG = '--mcp-stdio'
export const REQUEST_FLAG = '--spike-anfrage'
export const SERVER_NAME = 'therascript-versuch-268'

// Beim Bauen gesetzt (bauen.sh), nie das normale Datenverzeichnis
declare const __SPIKE_ROOT__: string
export const ROOT = __SPIKE_ROOT__ || join(homedir(), '.therascript-versuch-268')
export const SOCKET_PATH = join(ROOT, 'mcp.sock')
export const CONNECTIONS_PATH = join(ROOT, 'verbindungen.json')
const LOG_PATH = join(ROOT, 'protokoll.jsonl')

mkdirSync(ROOT, { recursive: true, mode: 0o700 })

export function log(role: 'bridge' | 'app', event: string, data: object = {}): void {
  const line = JSON.stringify({
    t: new Date().toISOString(),
    role,
    pid: process.pid,
    ppid: process.ppid,
    event,
    ...data
  })
  appendFileSync(LOG_PATH, line + '\n', { mode: 0o600 })
}

export function readLines(onLine: (line: string) => void): (chunk: Buffer) => void {
  let pending = Buffer.alloc(0)
  return (chunk) => {
    pending = Buffer.concat([pending, chunk])
    let end: number
    while ((end = pending.indexOf(10)) >= 0) {
      const line = pending.subarray(0, end).toString('utf8').trim()
      pending = pending.subarray(end + 1)
      if (line) onLine(line)
    }
  }
}
