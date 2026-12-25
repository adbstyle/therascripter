// VERSUCHSCODE zu Issue #268. Läuft in der sichtbaren App: nimmt Anfragen über den
// Unix-Socket an, prüft den Anfragenden, fragt die Person und gibt erst dann Inhalte frei.
import { app, dialog } from 'electron'
import { spawn } from 'child_process'
import { copyFileSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { createConnection, createServer, type Socket } from 'net'
import { homedir } from 'os'
import { join } from 'path'
import {
  BRIDGE_FLAG,
  CONNECTIONS_PATH,
  log,
  readLines,
  REQUEST_FLAG,
  ROOT,
  SERVER_NAME,
  SOCKET_PATH
} from './common'
import { judge, type CallerReport } from './identity'

const DECISION_WAIT_MS = 45_000

const TEST_DOSSIERS: Record<string, string> = {
  'D-7K2M': 'ERFUNDEN. [PERSON 1] berichtet von besserem Schlaf. Kennwort: Birnbaum.',
  'D-9QX4': 'ERFUNDEN. [PERSON 2] spricht über Prüfungsangst. Kennwort: Leuchtturm.'
}

interface Connection {
  id: string
  label: string
  dossiers: string[]
  acceptedAt: string
  renewedAt?: string
}
type Connections = Record<string, Connection>
interface Request {
  tool: string
  args: { dossier_id?: string }
  clientInfo: unknown
}

const load = (): Connections =>
  existsSync(CONNECTIONS_PATH) ? JSON.parse(readFileSync(CONNECTIONS_PATH, 'utf8')) : {}

function inspectCaller(socket: Socket): Promise<CallerReport> {
  const fd = (socket as unknown as { _handle: { fd: number } })._handle.fd
  const helper = app.isPackaged
    ? join(process.resourcesPath, 'bin', 'caller-identity')
    : (process.env.SPIKE_FAKE_IDENTITY ?? '')
  return new Promise((resolve) => {
    const child = spawn(helper, [], { stdio: ['ignore', 'pipe', 'pipe', fd] })
    let out = ''
    child.stdout?.on('data', (d) => (out += d))
    const fail = (error: string): void => resolve({ error } as CallerReport)
    child.on('error', (e) => fail(`Prüfprogramm: ${e.message}`))
    child.on('close', (code) => {
      try {
        resolve(JSON.parse(out))
      } catch {
        fail(`Prüfprogramm endete mit ${code}`)
      }
    })
  })
}

const pending = new Map<string, Promise<boolean>>()

function askPerson(key: string, label: string, tool: string): Promise<boolean> {
  const running = pending.get(key)
  if (running) return running
  const decision = (async () => {
    const existing = load()[key]
    log('app', 'anfrage-gezeigt', { key, tool, bestehend: existing?.id ?? null })
    app.focus({ steal: true })
    // Nur in der Entwicklung (Container ohne Bildschirm), im gepackten Build wirkungslos
    const auto = app.isPackaged ? undefined : process.env.SPIKE_AUTO_ANSWER
    const { response } = auto
      ? { response: Number(auto) }
      : await dialog.showMessageBox({
          type: 'question',
          title: 'Versuch #268',
          message: `${label} möchte auf Therascript zugreifen`,
          detail: existing
            ? `Für ${label} besteht bereits eine Verbindung (${existing.id}, darf ${existing.dossiers.join(', ')} lesen). Annehmen führt sie mit den neuen Rechten weiter.`
            : 'Es besteht noch keine Verbindung. Nur erfundene Testdaten.',
          buttons: ['Annehmen: nur D-7K2M', 'Annehmen: beide Dossiers', 'Ablehnen'],
          defaultId: 2,
          cancelId: 2,
          noLink: true
        })
    const accepted = response !== 2
    if (accepted) {
      const all = load()
      const now = new Date().toISOString()
      all[key] = {
        id: existing?.id ?? `V-${now.replace(/\D/g, '').slice(4, 14)}`,
        label,
        dossiers: response === 0 ? ['D-7K2M'] : Object.keys(TEST_DOSSIERS),
        acceptedAt: existing?.acceptedAt ?? now,
        ...(existing ? { renewedAt: now } : {})
      }
      writeFileSync(CONNECTIONS_PATH, JSON.stringify(all, null, 2), { mode: 0o600 })
    }
    log('app', 'entscheid', { key, accepted, verbindung: load()[key] ?? null })
    return accepted
  })().finally(() => pending.delete(key))
  pending.set(key, decision)
  return decision
}

async function answer(request: Request, report: CallerReport): Promise<string> {
  const verdict = judge(report)
  log('app', 'pruefung', { tool: request.tool, clientInfo: request.clientInfo, verdict, report })
  if (!verdict.ok) return `Therascript hat die Anfrage abgewiesen. ${verdict.reason}.`

  const mustAsk = request.tool === 'verbindung_anfragen' || !load()[verdict.key]
  if (mustAsk) {
    const decision = await Promise.race([
      askPerson(verdict.key, verdict.label, request.tool),
      new Promise<null>((r) => setTimeout(() => r(null), DECISION_WAIT_MS))
    ])
    if (decision === null) {
      log('app', 'wartezeit-abgelaufen', { tool: request.tool })
      return 'Die Anfrage ist in Therascript noch offen. Bitte dort annehmen und danach nochmals fragen.'
    }
    if (!decision) return 'Die Anfrage wurde in Therascript abgelehnt.'
  }

  const connection = load()[verdict.key]
  if (request.tool === 'verbindung_anfragen') return `Verbunden als ${connection.id}.`
  if (request.tool === 'dossiers_auflisten') {
    log('app', 'inhalt-geliefert', { verbindung: connection.id, dossiers: connection.dossiers })
    return `Lesbare Dossiers: ${connection.dossiers.join(', ')}`
  }
  const id = request.args.dossier_id ?? ''
  if (request.tool !== 'dossier_lesen' || !connection.dossiers.includes(id)) {
    log('app', 'verweigert', { verbindung: connection.id, dossier: id })
    return 'Diese Verbindung darf dieses Dossier nicht lesen.'
  }
  log('app', 'inhalt-geliefert', { verbindung: connection.id, dossiers: [id] })
  return TEST_DOSSIERS[id]
}

const claudeConfig = join(
  homedir(),
  'Library/Application Support/Claude/claude_desktop_config.json'
)

function changeClaudeConfig(install: boolean): string {
  const before = existsSync(claudeConfig) ? readFileSync(claudeConfig, 'utf8') : '{}'
  const backup = join(ROOT, 'claude_desktop_config.vorher.json')
  if (!existsSync(backup)) writeFileSync(backup, before, { mode: 0o600 })
  const config = JSON.parse(before) as { mcpServers?: Record<string, unknown> }
  const servers = { ...config.mcpServers }
  delete servers[SERVER_NAME]
  if (install) servers[SERVER_NAME] = { command: app.getPath('exe'), args: [BRIDGE_FLAG] }
  config.mcpServers = servers
  const tmp = `${claudeConfig}.therascript-tmp`
  if (existsSync(claudeConfig)) copyFileSync(claudeConfig, tmp)
  writeFileSync(tmp, JSON.stringify(config, null, 2))
  renameSync(tmp, claudeConfig)
  log('app', install ? 'eingerichtet' : 'entfernt', { exe: app.getPath('exe') })
  return install
    ? 'Eingerichtet. Beenden Sie Claude Desktop jetzt ganz (Cmd+Q) und öffnen Sie es wieder.'
    : 'Der Eintrag ist entfernt. Er verschwindet nach einem Neustart von Claude Desktop.'
}

async function showSetup(): Promise<void> {
  let entry: unknown = null
  try {
    entry = JSON.parse(readFileSync(claudeConfig, 'utf8')).mcpServers?.[SERVER_NAME] ?? null
  } catch {
    // Datei fehlt oder ist nicht lesbar
  }
  log('app', 'start-dialog', { eintragVorhanden: entry !== null })
  const { response } = await dialog.showMessageBox({
    title: 'Versuch #268',
    message: 'Versuch #268: Therascript in Claude Desktop',
    detail: `Eintrag in Claude Desktop: ${entry ? 'vorhanden' : 'fehlt'}\nNur erfundene Testdaten, eigener Datenordner.`,
    buttons: ['Schliessen', 'In Claude Desktop einrichten', 'Aus Claude Desktop entfernen'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (response === 0) return
  let message: string
  try {
    message = changeClaudeConfig(response === 1)
  } catch (error) {
    message = `Nicht geändert: ${String(error)}`
  }
  await dialog.showMessageBox({ message, buttons: ['OK'] })
}

/** false, wenn schon eine App läuft und diese den Socket bedient */
export async function startHost(): Promise<boolean> {
  // Vor ready verarbeitet Electron Socket-Ereignisse nicht zuverlässig
  await app.whenReady()
  const taken = await new Promise<boolean>((resolve) => {
    const probe = createConnection(SOCKET_PATH)
    probe.once('connect', () => {
      probe.destroy()
      resolve(true)
    })
    probe.once('error', () => resolve(false))
  })
  if (taken) {
    log('app', 'zweiter-start')
    return false
  }
  if (existsSync(SOCKET_PATH)) unlinkSync(SOCKET_PATH)

  const server = createServer({ pauseOnConnect: true }, (socket) => {
    socket.on('error', (e) => log('app', 'socket-fehler', { e: String(e) }))
    void inspectCaller(socket).then((report) => {
      socket.on(
        'data',
        readLines((line) => {
          const request = JSON.parse(line) as Request
          void answer(request, report)
            .catch((e) => `Fehler: ${String(e)}`)
            .then((text) => socket.end(JSON.stringify({ text }) + '\n'))
        })
      )
      socket.resume()
    })
  })
  await new Promise<void>((resolve) => {
    const mask = process.umask(0o077)
    server.listen(SOCKET_PATH, () => {
      process.umask(mask)
      resolve()
    })
  })
  const byRequest = process.argv.includes(REQUEST_FLAG)
  log('app', 'gestartet', { durchAnfrage: byRequest, home: app.getPath('home') })
  if (!byRequest) setTimeout(() => void showSetup(), 1500)
  return true
}
