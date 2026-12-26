import { randomUUID } from 'crypto'
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { basename, dirname, join } from 'path'
import { AI_CLIENT_KEYS, MCP_SERVER_NAME, type AiClientKey } from '../../shared/ai/clients'
import type { AiAppState } from '../../shared/types/AiConnection'

/**
 * Einrichten und Entfernen von Therascript in den Einstellungsdateien der
 * KI-Anwendungen (#260 AK 10, PC 6). Die Dateien gehören der KI-Anwendung:
 * geändert wird nur unser Eintrag unter `mcpServers`, und lässt sich eine
 * Datei nicht verlustfrei neu schreiben, wird sie nie geschrieben.
 */

type JsonObject = Record<string, unknown>

export type AiSetUpOutcome =
  | { ok: true }
  | { ok: false; reason: 'app-absent' | 'unreadable' | 'write-failed' }

export type AiRemoveOutcome = { ok: true } | { ok: false; reason: 'unreadable' | 'write-failed' }

export interface AiConfigOptions {
  /** Nur für Tests: unmittelbar vor der Prüfung auf gleichzeitige Änderungen. */
  beforeCommit?: () => void
}

const WRITE_ATTEMPTS = 3
const NEW_FILE_MODE = 0o600
const BOM = '\uFEFF'
/** Ab diesem Alter nimmt Claude Code seine Sperre als verwaist. */
const LOCK_STALE_MS = 10_000
const LOCK_WAIT_MS = 2_000
const LOCK_RETRY_MS = 50
const TEMPORARY_MARK = '.therascript-'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

interface AppSpec {
  /** Die Datei, die die KI-Anwendung liest. */
  file: (home: string) => string
  /** Alle Dateien, in denen ein Eintrag von uns stehen kann. */
  files: (home: string) => string[]
  /** true: die KI-Anwendung schreibt nur unter der Sperre `<Datei>.lock`. */
  locked: boolean
  present: (home: string) => boolean
  entry: (command: string) => JsonObject
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function hasContent(path: string): boolean {
  try {
    return statSync(path).size > 0
  } catch {
    return false
  }
}

const desktopFile = (home: string): string =>
  join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
const codeFile = (home: string): string => join(home, '.claude.json')
/** Ältere Installationen: ist diese Datei nicht leer, liest Claude Code nur sie. */
const legacyCodeFile = (home: string): string => join(home, '.claude', '.config.json')

const APPS: Record<AiClientKey, AppSpec> = {
  'claude-desktop': {
    file: desktopFile,
    files: (home) => [desktopFile(home)],
    locked: false,
    present: (home) => isDirectory(join(home, 'Library', 'Application Support', 'Claude')),
    entry: (command) => ({ command, args: [] })
  },
  'claude-code': {
    file: (home) => (hasContent(legacyCodeFile(home)) ? legacyCodeFile(home) : codeFile(home)),
    files: (home) =>
      [legacyCodeFile(home), codeFile(home)].filter(
        (file) => file === codeFile(home) || hasContent(file)
      ),
    locked: true,
    present: (home) => existsSync(join(home, '.claude.json')) || existsSync(join(home, '.claude')),
    entry: (command) => ({ type: 'stdio', command, args: [] })
  }
}

export function aiConfigFile(client: AiClientKey, home: string): string {
  return APPS[client].file(home)
}

interface Format {
  bom: boolean
  indent: string
  eol: '\n' | '\r\n'
  finalNewline: boolean
}

interface Snapshot {
  /** Ziel eines symbolischen Links, sonst die Datei selbst. */
  target: string
  /** null: Datei fehlt. */
  bytes: Buffer | null
  mode: number
  root: JsonObject
  format: Format
  /** false: Neu schreiben würde Werte verändern oder verlieren. */
  lossless: boolean
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Zeichenketten und übrige Zeichen gültigen JSONs, ohne Leerraum. Kein
 * Ausdruck über die ganze Zeichenkette: der läuft bei langen Texten mit vielen
 * Maskierungen aus dem Stapel.
 */
function* jsonTokens(text: string): Generator<string> {
  const other = /[{}[\]:,]|[^ \t\r\n{}[\]:,"]+/y
  let start = 0
  while (start < text.length) {
    if (text[start] === '"') {
      let end = start
      let backslashes: number
      do {
        end = text.indexOf('"', end + 1)
        backslashes = 0
        while (text[end - 1 - backslashes] === '\\') backslashes++
      } while (end >= 0 && backslashes % 2 === 1)
      if (end < 0) return
      yield text.slice(start, end + 1)
      start = end + 1
    } else {
      other.lastIndex = start
      const match = other.exec(text)
      if (match) yield match[0]
      start = match ? other.lastIndex : start + 1
    }
  }
}

/**
 * Ergibt Neu-Schreiben dieselben Zeichen (Leerraum ausgenommen)? Fängt grosse
 * Zahlen, andere Zahlschreibweisen, doppelte und umsortierte Schlüssel.
 * Zeichenketten zählen nach ihrem Inhalt, nicht nach der Schreibweise.
 */
function survivesRoundTrip(source: string, value: unknown): boolean {
  const rewritten = jsonTokens(JSON.stringify(value))
  for (const token of jsonTokens(source)) {
    const other: string | undefined = rewritten.next().value
    if (token === other) continue
    if (!token.startsWith('"') || !other?.startsWith('"')) return false
    if (JSON.parse(token) !== JSON.parse(other)) return false
  }
  return rewritten.next().done === true
}

function resolveTarget(file: string): { target: string; exists: boolean } {
  let link: boolean
  try {
    link = lstatSync(file).isSymbolicLink()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { target: file, exists: false }
    throw error
  }
  // Ein Link ins Leere wirft: wir raten nicht, wo die Datei entstehen soll
  return { target: link ? realpathSync(file) : file, exists: true }
}

/** null: nicht lesbar oder kein JSON-Objekt. */
function readSnapshot(file: string): Snapshot | null {
  try {
    const { target, exists } = resolveTarget(file)
    if (!exists) {
      return {
        target,
        bytes: null,
        mode: NEW_FILE_MODE,
        root: {},
        format: { bom: false, indent: '  ', eol: '\n', finalNewline: true },
        lossless: true
      }
    }
    const stats = statSync(target)
    if (!stats.isFile()) return null
    const bytes = readFileSync(target)
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const bom = text.startsWith(BOM)
    const body = bom ? text.slice(1) : text
    const root: unknown = JSON.parse(body)
    if (!isObject(root)) return null
    const indent = /\n([ \t]+)(?=\S)/.exec(body)?.[1]
    return {
      target,
      bytes,
      mode: stats.mode & 0o7777,
      root,
      format: {
        bom,
        indent: indent ?? (Object.keys(root).length === 0 ? '  ' : ''),
        eol: body.includes('\r\n') ? '\r\n' : '\n',
        finalNewline: body.endsWith('\n')
      },
      lossless: survivesRoundTrip(body, root)
    }
  } catch {
    return null
  }
}

function serialize(root: JsonObject, format: Format): string {
  // Zeichenketten enthalten keine rohen Zeilenumbrüche: jedes \n ist Formatierung
  const json = JSON.stringify(root, null, format.indent).replaceAll('\n', format.eol)
  return `${format.bom ? BOM : ''}${json}${format.finalNewline ? format.eol : ''}`
}

function changedSince(file: string, snapshot: Snapshot): boolean {
  const { target, exists } = resolveTarget(file)
  if (target !== snapshot.target || exists !== (snapshot.bytes !== null)) return true
  return snapshot.bytes !== null && !readFileSync(target).equals(snapshot.bytes)
}

/** Atomar ersetzen; false, wenn die Datei inzwischen geändert wurde. */
function replaceFile(
  file: string,
  snapshot: Snapshot,
  content: string,
  options: AiConfigOptions
): boolean {
  const temporary = `${snapshot.target}${TEMPORARY_MARK}${randomUUID()}`
  let renamed = false
  try {
    // Erst nur für den Besitzer: die Datei kann Zugangsdaten enthalten
    const fd = openSync(temporary, 'wx', NEW_FILE_MODE)
    try {
      writeFileSync(fd, content)
      fchmodSync(fd, snapshot.mode)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    options.beforeCommit?.()
    if (changedSince(file, snapshot)) return false
    renameSync(temporary, snapshot.target)
    renamed = true
    return true
  } finally {
    if (!renamed) {
      try {
        unlinkSync(temporary)
      } catch {
        // nie entstanden
      }
    }
  }
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Führt `run` unter der Sperre aus, die auch Claude Code nimmt: ein Ordner
 * `<Datei>.lock`, neben dem Link selbst, nicht neben seinem Ziel. null, wenn
 * sie nicht frei wird.
 */
function withLock<T>(file: string, run: () => T): T | null {
  const lock = `${file}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    let age: number
    try {
      age = Date.now() - statSync(lock).mtimeMs
    } catch {
      continue // eben freigegeben
    }
    if (age > LOCK_STALE_MS) rmdirSync(lock)
    else if (Date.now() >= deadline) return null
    else sleep(LOCK_RETRY_MS)
  }
  try {
    return run()
  } finally {
    try {
      rmdirSync(lock)
    } catch {
      // als verwaist entfernt
    }
  }
}

/**
 * Ein Absturz vor dem Umbenennen lässt eine volle Kopie der fremden Datei
 * liegen, samt Zugangsdaten. Sie verschwindet beim nächsten Zugriff.
 */
function removeLeftovers(file: string): void {
  try {
    const { target } = resolveTarget(file)
    const prefix = `${basename(target)}${TEMPORARY_MARK}`
    for (const name of readdirSync(dirname(target))) {
      if (name.startsWith(prefix) && UUID.test(name.slice(prefix.length))) {
        unlinkSync(join(dirname(target), name))
      }
    }
  } catch {
    // Ordner fehlt oder ist nicht lesbar: beim nächsten Mal
  }
}

/**
 * Liest, ändert und schreibt; `change` gibt null zurück, wenn nichts zu tun ist.
 * Kam eine Änderung der KI-Anwendung dazwischen, beginnt es von vorn.
 */
function updateConfig(
  file: string,
  locked: boolean,
  change: (root: JsonObject, servers: JsonObject) => JsonObject | null,
  options: AiConfigOptions
): AiRemoveOutcome {
  const update = (): AiRemoveOutcome => {
    removeLeftovers(file)
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const snapshot = readSnapshot(file)
      if (!snapshot) return { ok: false, reason: 'unreadable' }
      const servers = snapshot.root.mcpServers ?? {}
      if (!isObject(servers)) return { ok: false, reason: 'unreadable' }
      const next = change(snapshot.root, servers)
      if (!next) return { ok: true }
      if (!snapshot.lossless) return { ok: false, reason: 'unreadable' }
      if (replaceFile(file, snapshot, serialize(next, snapshot.format), options)) {
        return { ok: true }
      }
    }
    return { ok: false, reason: 'write-failed' }
  }
  try {
    return (locked ? withLock(file, update) : update()) ?? { ok: false, reason: 'write-failed' }
  } catch (error) {
    console.error(
      '[AI] Einstellungsdatei nicht geschrieben:',
      (error as NodeJS.ErrnoException).code ?? 'unbekannt'
    )
    return { ok: false, reason: 'write-failed' }
  }
}

export function readAiAppState(client: AiClientKey, home: string, command: string): AiAppState {
  const app = APPS[client]
  if (!app.present(home)) return 'absent'
  const snapshot = readSnapshot(app.file(home))
  if (!snapshot?.lossless) return 'unreadable'
  const servers = snapshot.root.mcpServers ?? {}
  if (!isObject(servers)) return 'unreadable'
  if (!Object.hasOwn(servers, MCP_SERVER_NAME)) return 'not-set-up'
  const entry = servers[MCP_SERVER_NAME]
  return isObject(entry) && entry.command === command ? 'set-up' : 'other-copy'
}

export function setUpAiApp(
  client: AiClientKey,
  home: string,
  command: string,
  options: AiConfigOptions = {}
): AiSetUpOutcome {
  const app = APPS[client]
  if (!app.present(home)) return { ok: false, reason: 'app-absent' }
  return updateConfig(
    app.file(home),
    app.locked,
    (root, servers) => ({
      ...root,
      mcpServers: { ...servers, [MCP_SERVER_NAME]: app.entry(command) }
    }),
    options
  )
}

/** Fehlt der Eintrag oder die Datei, ist das ein Erfolg und nichts wird geschrieben. */
export function removeFromAiApp(
  client: AiClientKey,
  home: string,
  options: AiConfigOptions = {}
): AiRemoveOutcome {
  const app = APPS[client]
  for (const file of app.files(home)) {
    // Ohne Ordner kann es weder Eintrag noch Sperre geben
    if (!isDirectory(dirname(file))) continue
    const result = updateConfig(
      file,
      app.locked,
      (root, servers) => {
        if (!Object.hasOwn(servers, MCP_SERVER_NAME)) return null
        const { [MCP_SERVER_NAME]: _removed, ...rest } = servers
        return { ...root, mcpServers: rest }
      },
      options
    )
    if (!result.ok) return result
  }
  return { ok: true }
}

/** Deinstallation (#260 PC 7): die KI-Anwendungen, aus denen es nicht gelang. */
export function removeFromAllAiApps(home: string): AiClientKey[] {
  return AI_CLIENT_KEYS.filter((client) => !removeFromAiApp(client, home).ok)
}
