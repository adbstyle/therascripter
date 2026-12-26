import { spawn } from 'child_process'
import type { Socket } from 'net'
import type { AiClientKey } from '../../shared/ai/clients'
import { buildSubprocessEnv } from '../utils/subprocess'
import { judge, type Verdict } from './judge'

/**
 * Ruft `therascript-mcp --identify` mit dem angenommenen Socket als fd 3 auf.
 * Nicht über `runSubprocess`: das kennt keine zusätzlichen Deskriptoren.
 */

export const IDENTIFY_TIMEOUT_MS = 10_000
const MAX_REPORT_CHARS = 256 * 1024

/** Deskriptor des Sockets; Node bietet ihn nur über das interne Handle an. */
export function socketFd(socket: Socket): number | null {
  const fd = (socket as unknown as { _handle?: { fd?: unknown } | null })._handle?.fd
  return typeof fd === 'number' && Number.isInteger(fd) && fd >= 0 ? fd : null
}

/** Bericht des Prüfprogramms; bei jedem Fehler `{ error }`, was `judge` abweist. */
export function runIdentify(
  helperPath: string,
  fd: number,
  timeoutMs: number = IDENTIFY_TIMEOUT_MS
): Promise<unknown> {
  return new Promise((resolve) => {
    let done = false
    let stdout = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    let child: ReturnType<typeof spawn>
    const finish = (value: unknown): void => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve(value)
    }
    const abort = (error: string): void => {
      child.kill('SIGKILL')
      finish({ error })
    }
    try {
      child = spawn(helperPath, ['--identify'], {
        stdio: ['ignore', 'pipe', 'ignore', fd],
        env: buildSubprocessEnv()
      })
    } catch {
      finish({ error: 'spawn' })
      return
    }
    timer = setTimeout(() => abort('timeout'), timeoutMs)
    child.on('error', () => finish({ error: 'spawn' }))
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > MAX_REPORT_CHARS) abort('too-large')
    })
    child.on('close', (code) => {
      if (code !== 0) return finish({ error: 'exit' })
      try {
        finish(JSON.parse(stdout))
      } catch {
        finish({ error: 'json' })
      }
    })
  })
}

export interface CallerJudgeOptions {
  helperPath: string
  /** Nur Entwicklung ohne echte Signatur: ersetzt Prüfung und Urteil. */
  devClient?: AiClientKey | null
  timeoutMs?: number
}

export function createCallerJudge(
  options: CallerJudgeOptions
): (socket: Socket) => Promise<Verdict> {
  return async (socket) => {
    if (options.devClient) return { kind: 'client', client: options.devClient }
    const fd = socketFd(socket)
    if (fd === null) return { kind: 'reject', reason: 'no-fd' }
    return judge(await runIdentify(options.helperPath, fd, options.timeoutMs))
  }
}
