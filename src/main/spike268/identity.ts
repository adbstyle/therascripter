// VERSUCHSCODE zu Issue #268. Bewertet, was caller-identity über den Anfragenden meldet.
export interface ProcessIdentity {
  pid: number
  ppid: number
  path: string
  identifier: string
  team: string
  cdhash: string
  valid: boolean
  anthropic: boolean
  status: number
}

export interface CallerReport {
  host: ProcessIdentity
  peer: ProcessIdentity
  /** Vom Elternprozess des Anfragenden aufwärts */
  chain: ProcessIdentity[]
  responsiblePid: number
  error?: string
}

export const KNOWN_CLIENTS: Record<string, string> = {
  'com.anthropic.claudefordesktop': 'Claude Desktop',
  'com.anthropic.claude-code': 'Claude Code'
}

export type Verdict =
  | { ok: true; key: string; label: string; rootPid: number }
  | { ok: false; reason: string }

/**
 * Der Anfragende muss dieselbe App sein wie der Host, und jeder Prozess zwischen ihm
 * und der KI-Anwendung muss gültig von Anthropic signiert sein. Ein fremdes Programm
 * dazwischen (Shell, Wrapper) führt zur Ablehnung.
 */
export function judge(report: CallerReport): Verdict {
  if (report.error) return { ok: false, reason: report.error }
  const { host, peer, chain } = report
  if (!peer.valid || !peer.cdhash || peer.cdhash !== host.cdhash) {
    return { ok: false, reason: 'Anfragender Prozess ist nicht Therascript selbst' }
  }
  for (const p of chain) {
    if (!p.valid || !p.anthropic) {
      return { ok: false, reason: `Nicht von Anthropic signiert: ${p.path || p.pid}` }
    }
    const label = KNOWN_CLIENTS[p.identifier]
    if (label) return { ok: true, key: `${p.team}/${p.identifier}`, label, rootPid: p.pid }
  }
  return { ok: false, reason: 'Keine bekannte KI-Anwendung in der Prozesskette' }
}
