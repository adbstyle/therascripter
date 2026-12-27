/**
 * Fortschritt der Verarbeitung von Werken (#278): ein gemeinsamer Speicher mit
 * einer Anmeldung am Push `literature:progress`. Gelesen wird pro Werk, so
 * rendert ein Push nur die Anzeige dieses Werks neu.
 */

import { useSyncExternalStore } from 'react'
import type { LiteratureProgress } from '../../../shared/types/Literature'

const progress = new Map<string, LiteratureProgress>()
const listeners = new Set<() => void>()
let unsubscribe: (() => void) | null = null

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  unsubscribe ??= window.api.literature.onProgress((next) => {
    progress.set(next.workId, next)
    emit()
  })
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    unsubscribe?.()
    unsubscribe = null
    // Ohne Anmeldung veraltet der Stand
    progress.clear()
  }
}

export function useWorkProgress(workId: string): LiteratureProgress | undefined {
  return useSyncExternalStore(subscribe, () => progress.get(workId))
}

/** Verwirft den Stand aller Werke, an denen gerade nicht gearbeitet wird. */
export function keepProgressOf(runningIds: ReadonlySet<string>): void {
  let changed = false
  for (const id of [...progress.keys()]) {
    if (!runningIds.has(id)) changed = progress.delete(id) || changed
  }
  if (changed) emit()
}
