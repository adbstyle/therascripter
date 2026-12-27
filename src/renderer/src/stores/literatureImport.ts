/**
 * Dateien, die beim letzten Hinzufügen von Werken abgelehnt wurden (#278 AK 8).
 * Nur im Speicher: der Hinweis bleibt über Seitenwechsel stehen, bis der USER
 * ihn schliesst oder erneut Werke hinzufügt.
 */

import { useSyncExternalStore } from 'react'
import type { LiteratureImportResult } from '../../../shared/types/Literature'

export type ImportFailure = LiteratureImportResult['failed'][number]

const NONE: readonly ImportFailure[] = []

let failures: readonly ImportFailure[] = NONE
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setImportFailures(next: readonly ImportFailure[]): void {
  failures = next.length > 0 ? next : NONE
  for (const listener of listeners) listener()
}

export function useImportFailures(): readonly ImportFailure[] {
  return useSyncExternalStore(subscribe, () => failures)
}
