import type { AiRightsMap } from '../components/ai/aiRights'

/**
 * Eingaben zu offenen Anfragen einer KI-Anwendung (#260): sie überleben den
 * Seitenwechsel. Nur im Speicher, wie die Anfrage selbst.
 */
export interface AiRequestDraft {
  name: string
  rights: AiRightsMap
  /** `updatedAt` der bestehenden Verbindung, auf deren Stand die Eingaben beruhen. */
  basis: string | null
}

const drafts = new Map<string, AiRequestDraft>()

/**
 * Hat sich die Verbindung seither geändert, gilt der Entwurf nicht mehr: sonst
 * gäbe «Annehmen» entzogene Rechte zurück (#240 PC 1).
 */
export function readAiRequestDraft(
  requestId: string,
  basis: string | null
): AiRequestDraft | undefined {
  const draft = drafts.get(requestId)
  return draft?.basis === basis ? draft : undefined
}

export function writeAiRequestDraft(requestId: string, draft: AiRequestDraft): void {
  drafts.set(requestId, draft)
}

/** Verwirft die Entwürfe aller Anfragen, die nicht mehr offen sind. */
export function pruneAiRequestDrafts(openIds: readonly string[]): void {
  for (const id of drafts.keys()) if (!openIds.includes(id)) drafts.delete(id)
}
