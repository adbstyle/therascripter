import { spawn } from 'child_process'
import { accessSync, constants } from 'fs'
import { StringDecoder } from 'string_decoder'

// Shared subprocess runner for all ML tool invocations (whisper-cli, python
// sidecar, llama-cli, vision-ocr). Centralizes the lifecycle handling
// that was previously duplicated — subtly differently — across six wrappers:
//
// - Pre-aborted-signal guard (addEventListener('abort') does NOT fire for an
//   already-aborted signal; without the guard the process would run
//   unsupervised — live-verified leak, PR #79 Bug #2).
// - SIGTERM → killGraceMs → SIGKILL escalation on BOTH timeout and abort.
//   The old wrappers escalated only on abort; their timeout path sent a lone
//   SIGTERM and removed the abort listener, leaving a zombie if the process
//   ignored SIGTERM (torch inside a native call does).
// - Resolution only after 'close' — the process is provably gone, no early
//   reject while the child still runs.
// - stderr tail ring-buffer so a chatty process cannot balloon memory.
//
// Policy stays with the callers: runSubprocess RESOLVES on any exit (including
// non-zero codes, timeout and abort — see SubprocessResult flags) and rejects
// only when the process could not be started at all. Error mapping to German
// user-facing messages lives in the services.

export interface SubprocessOptions {
  bin: string
  args: string[]
  /** No timeout when omitted. */
  timeoutMs?: number
  signal?: AbortSignal
  /** Wrap in `nice -n <n>` (NFR-23 QoS). */
  nice?: number
  /** Merged over the Whitelist-Env (buildSubprocessEnv), NICHT über process.env. */
  env?: Record<string, string | undefined>
  /** 'ignore' for callers that read output from files (whisper -ojf). */
  stdout?: 'capture' | 'ignore'
  /** Called once per complete stderr line (progress parsing). */
  onStderrLine?: (line: string) => void
  /** Grace period between SIGTERM and SIGKILL. Default 5000 ms. */
  killGraceMs?: number
  /**
   * stderr-Tail-Cap in UTF-16-Code-Units (String.length), Default 64 Ki.
   * Bei Multi-Byte-Output (Umlaute) weicht die Byte-Größe leicht ab —
   * als Speicher-Schranke gegen unbounded growth ist das gleichwertig.
   */
  maxStderrBytes?: number
}

export interface SubprocessResult {
  stdout: string
  /** Tail-capped at maxStderrBytes. */
  stderr: string
  /** null when the process was killed by a signal. */
  code: number | null
  /**
   * Signal, mit dem der Prozess endete (z. B. 'SIGKILL'), sonst null. Ein
   * SIGKILL ohne timedOut/aborted kam von aussen — macOS beendet so ein
   * blockiertes Werkzeug beim Start (#168), aber auch bei Speichermangel.
   */
  exitSignal: NodeJS.Signals | null
  timedOut: boolean
  aborted: boolean
}

const DEFAULT_KILL_GRACE_MS = 5_000
const DEFAULT_MAX_STDERR_BYTES = 64 * 1024

// Whitelist-Env statt process.env-Vererbung: In der gepackten App (Finder-
// Launch) sehen die Subprozesse ohnehin nur die minimale launchd-Umgebung —
// im Dev-Modus dagegen die volle Login-Shell (PATH mit /opt/homebrew/bin,
// HF_TOKEN, HF_HOME, DYLD_*, PYTHONPATH, …). Diese Variablen haben Fehler
// maskiert, die erst auf Endnutzer-Macs auftraten (z. B. flair-Modelle aus
// ~/.cache/huggingface statt ~/.therascript). Die Whitelist macht Dev und
// Prod deckungsgleich; anders als eine Scrub-Liste kann sie nicht veralten.
// PATH ist gepinnt, weil der nice-Wrapper argv[0] über PATH auflöst
// (/usr/bin/nice). Policy-Variablen (OMP_NUM_THREADS etc.) bleiben Sache
// der Caller via opts.env.
export function buildSubprocessEnv(
  overrides?: Record<string, string | undefined>
): Record<string, string | undefined> {
  const base: Record<string, string | undefined> = {
    HOME: process.env.HOME,
    USER: process.env.USER,
    LOGNAME: process.env.LOGNAME,
    TMPDIR: process.env.TMPDIR,
    SHELL: process.env.SHELL,
    __CF_USER_TEXT_ENCODING: process.env.__CF_USER_TEXT_ENCODING,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin'
  }
  if (process.env.LANG !== undefined) {
    base.LANG = process.env.LANG
  }
  return { ...base, ...overrides }
}

// async, damit der synchrone accessSync-Throw als Rejection ankommt statt
// als Sync-Exception am Call-Site.
export async function runSubprocess(opts: SubprocessOptions): Promise<SubprocessResult> {
  const killGraceMs = opts.killGraceMs ?? DEFAULT_KILL_GRACE_MS
  const maxStderrBytes = opts.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES
  const captureStdout = opts.stdout !== 'ignore'

  // Crisp start failure even under nice-wrapping: with `nice` as argv[0] the
  // 'error' event only fires if nice itself is missing — a missing target
  // binary would surface as an opaque exit code instead.
  accessSync(opts.bin, constants.X_OK)

  // Pre-aborted guard: 'abort' listeners never fire for an already-aborted
  // signal, so spawning would leak an unsupervised process.
  if (opts.signal?.aborted) {
    return { stdout: '', stderr: '', code: null, exitSignal: null, timedOut: false, aborted: true }
  }

  return new Promise((resolve, reject) => {
    const argv0 = opts.nice !== undefined ? 'nice' : opts.bin
    const argv =
      opts.nice !== undefined ? ['-n', String(opts.nice), opts.bin, ...opts.args] : opts.args

    const proc = spawn(argv0, argv, {
      stdio: ['ignore', captureStdout ? 'pipe' : 'ignore', 'pipe'],
      env: buildSubprocessEnv(opts.env),
      // Eigene Process-Group: Kill-Eskalation trifft die GANZE Gruppe. Ohne
      // das hält ein Kind des Targets (z. B. torch-Worker, sh-Subprozess) die
      // stderr-Pipe offen — 'close' feuert dann erst, wenn das Enkelkind von
      // selbst stirbt, und der "gekillte" Task lebt unsichtbar weiter.
      detached: true
    })

    let stdout = ''
    let stderr = ''
    let stderrLineBuffer = ''
    let timedOut = false
    let aborted = false
    let killTimer: ReturnType<typeof setTimeout> | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null

    // Signal an die ganze Process-Group (negative PID); Fallback auf den
    // direkten Kill, falls die Gruppe schon weg ist.
    const killGroup = (sig: NodeJS.Signals): void => {
      try {
        if (proc.pid !== undefined) {
          process.kill(-proc.pid, sig)
        } else {
          proc.kill(sig)
        }
      } catch {
        try {
          proc.kill(sig)
        } catch {
          // process already gone
        }
      }
    }

    // SIGTERM now, SIGKILL after the grace period. Idempotent — the first
    // caller (timeout or abort) wins; a second invocation is a no-op because
    // the flags are already set and kill() on a dead process is harmless.
    const terminate = (): void => {
      killGroup('SIGTERM')
      if (killTimer === null) {
        killTimer = setTimeout(() => {
          killGroup('SIGKILL')
        }, killGraceMs)
      }
    }

    const onAbort = (): void => {
      aborted = true
      terminate()
    }
    opts.signal?.addEventListener('abort', onAbort)

    if (opts.timeoutMs !== undefined) {
      timeoutTimer = setTimeout(() => {
        timedOut = true
        terminate()
      }, opts.timeoutMs)
    }

    const cleanup = (): void => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (timeoutTimer !== null) clearTimeout(timeoutTimer)
      if (killTimer !== null) clearTimeout(killTimer)
    }

    // A character may be split between two chunks
    const decoder = new StringDecoder('utf8')
    if (captureStdout) {
      proc.stdout!.on('data', (chunk: Buffer) => {
        stdout += decoder.write(chunk)
      })
    }

    proc.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stderr += text
      if (stderr.length > maxStderrBytes) {
        stderr = stderr.slice(stderr.length - maxStderrBytes)
      }
      if (opts.onStderrLine) {
        stderrLineBuffer += text
        const lines = stderrLineBuffer.split('\n')
        stderrLineBuffer = lines.pop() ?? ''
        for (const line of lines) {
          opts.onStderrLine(line)
        }
      }
    })

    proc.on('error', (err) => {
      cleanup()
      reject(err)
    })

    proc.on('close', (code, signal) => {
      cleanup()
      if (opts.onStderrLine && stderrLineBuffer.length > 0) {
        opts.onStderrLine(stderrLineBuffer)
      }
      stdout += decoder.end()
      resolve({ stdout, stderr, code, exitSignal: signal, timedOut, aborted })
    })
  })
}
