/**
 * KI-Anwendungen, mit denen sich Therascript verbinden lässt (Epic #238, #260
 * OOS 1). `identifier` ist die Kennung der Apple-Signatur, an der Therascript
 * den anfragenden Prozess erkennt — nie der Name, den er selbst meldet.
 */
export const AI_CLIENT_KEYS = ['claude-desktop', 'claude-code'] as const

export type AiClientKey = (typeof AI_CLIENT_KEYS)[number]

export const AI_CLIENTS: Record<AiClientKey, { label: string; identifier: string }> = {
  'claude-desktop': { label: 'Claude Desktop', identifier: 'com.anthropic.claudefordesktop' },
  'claude-code': { label: 'Claude Code', identifier: 'com.anthropic.claude-code' }
}

/** Name des Eintrags in den Einstellungen der KI-Anwendung (`mcpServers`). */
export const MCP_SERVER_NAME = 'therascript'
