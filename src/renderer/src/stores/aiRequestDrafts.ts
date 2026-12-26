import type { AiRightsMap } from '../components/ai/aiRights'

/**
 * Eingaben zu offenen Anfragen einer KI-Anwendung (#260): sie überleben den
 * Seitenwechsel. Nur im Speicher, wie die Anfrage selbst.
 */
export interface AiRequestDraft {
  name: string
  rights: AiRightsMap
}

const drafts = new Map<string, AiRequestDraft>()

export function readAiRequestDraft(requestId: string): AiRequestDraft | undefined {
  return drafts.get(requestId)
}

export function writeAiRequestDraft(requestId: string, draft: AiRequestDraft): void {
  drafts.set(requestId, draft)
}

/** Verwirft die Entwürfe aller Anfragen, die nicht mehr offen sind. */
export function pruneAiRequestDrafts(openIds: readonly string[]): void {
  for (const id of drafts.keys()) if (!openIds.includes(id)) drafts.delete(id)
}
