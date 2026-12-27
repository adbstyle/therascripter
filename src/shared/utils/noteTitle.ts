import { parsePlaceholderSnapshot, resolvePlaceholders } from './resolvePlaceholders'
import type { EntityMap } from '../types/EntityMap'

/** Eigener Titel im Klartext, mit denselben Regeln wie der Titel einer Sitzung. */
export function plainNoteTitle(
  title: string,
  entityMapJson: string | null,
  snapshotJson: string | null
): string {
  const entityMap = entityMapJson ? (JSON.parse(entityMapJson) as EntityMap) : null
  return resolvePlaceholders(title, entityMap, parsePlaceholderSnapshot(snapshotJson))
}
