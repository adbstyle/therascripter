import { BrowserWindow } from 'electron'
import { MAX_CHANGED_IDS } from '../../shared/validation/change-event-schemas'
import type { ExportSources } from './MarkdownExport'

/**
 * Änderungs-Events an den Renderer (Epic #192): `sessions:changed` und
 * `dossiers:changed`, Payload `{ deletedIds }`. Statt dass jede Ansicht nach
 * einer eigenen Aktion von Hand neu lädt, meldet der Main-Prozess jede
 * Änderung, die eine Liste betrifft, und die Listen laden selbst nach.
 *
 * Gebündelt per setImmediate: alle Meldungen eines Ticks ergeben pro Kanal
 * genau ein Event, die gelöschten IDs werden vereinigt. Ein Löschen, das viele
 * Sitzungen mitnimmt, löst so keinen Refetch-Sturm aus; mehr als
 * MAX_CHANGED_IDS IDs gehen in Teilen hinaus (Schema-Grenze).
 */

type Channel =
  | 'sessions:changed'
  | 'dossiers:changed'
  | 'notes:changed'
  | 'recent:changed'
  | 'literature:changed'
type Sender = (channel: Channel, data: { deletedIds: string[] }) => void

/** Ohne Fenster (Start, Tests ohne Electron) wird still nichts gesendet. */
const sendToWindows: Sender = (channel, data) => {
  let windows: BrowserWindow[]
  try {
    windows = BrowserWindow.getAllWindows()
  } catch {
    // Electron nicht verfügbar (Tests mit Teil-Mock) — die nächste Abfrage holt alles
    return
  }
  for (const win of windows) {
    if (!win.isDestroyed()) win.webContents.send(channel, data)
  }
}

const pending = new Map<Channel, Set<string>>()
let scheduled = false
let send: Sender = sendToWindows

function flush(): void {
  scheduled = false
  const batches = [...pending.entries()]
  pending.clear()
  for (const [channel, ids] of batches) {
    const all = [...ids]
    if (all.length === 0) {
      send(channel, { deletedIds: [] })
      continue
    }
    for (let i = 0; i < all.length; i += MAX_CHANGED_IDS) {
      send(channel, { deletedIds: all.slice(i, i + MAX_CHANGED_IDS) })
    }
  }
}

function enqueue(channel: Channel, deletedIds: readonly string[]): void {
  let ids = pending.get(channel)
  if (!ids) {
    ids = new Set()
    pending.set(channel, ids)
  }
  for (const id of deletedIds) ids.add(id)
  if (!scheduled) {
    scheduled = true
    setImmediate(flush)
  }
}

/**
 * Sitzungen haben sich geändert (angelegt, Titel, Status, Zusammenfassung,
 * gelöscht). `deletedIds` nennt gelöschte Sitzungen — der Renderer entfernt
 * sie damit auch aus dem Verlauf der besuchten Seiten (#213 PC 3).
 */
export function notifySessionsChanged(deletedIds: readonly string[] = []): void {
  // Synchron vor dem gebündelten Event: was gelöschte Sitzungen im Speicher
  // hält (Vektoren der Suche), lässt sie sofort los (#209 PC 1)
  if (deletedIds.length > 0) informListeners(deletionListeners, deletedIds)
  enqueue('sessions:changed', deletedIds)
}

type DeletionListener = (deletedIds: readonly string[]) => void
const deletionListeners = new Set<DeletionListener>()
const dossierDeletionListeners = new Set<DeletionListener>()
const noteDeletionListeners = new Set<DeletionListener>()
type OutdatedListener = (kind: keyof ExportSources, ids: readonly string[]) => void
const outdatedListeners = new Set<OutdatedListener>()

function informListeners<A extends unknown[]>(
  listeners: Set<(...args: A) => void>,
  ...args: A
): void {
  for (const listener of listeners) {
    try {
      listener(...args)
    } catch (error) {
      console.error('[ChangeEvents] Beobachter fehlgeschlagen:', error)
    }
  }
}

/**
 * Main-seitig, synchron: gelöschte bzw. zum Löschen markierte Sitzungen
 * (Epic #192 — Vektorspeicher der Suche). Gibt die Abmeldung zurück.
 */
export function onSessionsDeleted(listener: (deletedIds: readonly string[]) => void): () => void {
  deletionListeners.add(listener)
  return () => deletionListeners.delete(listener)
}

/** Main-seitig, synchron: gelöschte Notizen (Vektorspeicher der Suche, #265). */
export function onNotesDeleted(listener: DeletionListener): () => void {
  noteDeletionListeners.add(listener)
  return () => noteDeletionListeners.delete(listener)
}

/** Main-seitig, synchron: gelöschte Patientendossiers (kopierte Datei, #247). */
export function onDossiersDeleted(listener: DeletionListener): () => void {
  dossierDeletionListeners.add(listener)
  return () => dossierDeletionListeners.delete(listener)
}

/**
 * Main-seitig, synchron: aus Sitzungen bzw. Patientendossiers wurde etwas
 * entfernt oder ersetzt, das in der kopierten Datei stehen kann (Rolle oder
 * Zuordnung eines Sprechers, Dossier einer Sitzung, #257).
 */
export function onExportOutdated(listener: OutdatedListener): () => void {
  outdatedListeners.add(listener)
  return () => outdatedListeners.delete(listener)
}

/** Nicht für reine Ergänzungen: sie machen die kopierte Datei nicht falsch. */
export function notifyExportOutdated(kind: keyof ExportSources, ids: readonly string[]): void {
  informListeners(outdatedListeners, kind, ids)
}

/** Patientendossiers haben sich geändert; `deletedIds` nennt gelöschte. */
export function notifyDossiersChanged(deletedIds: readonly string[] = []): void {
  if (deletedIds.length > 0) informListeners(dossierDeletionListeners, deletedIds)
  enqueue('dossiers:changed', deletedIds)
}

/** Notizen haben sich geändert (#265); `deletedIds` nennt gelöschte. */
export function notifyNotesChanged(deletedIds: readonly string[] = []): void {
  if (deletedIds.length > 0) informListeners(noteDeletionListeners, deletedIds)
  enqueue('notes:changed', deletedIds)
}

const literatureDeletionListeners = new Set<DeletionListener>()
type WorkListener = (workId: string) => void
const literatureTextListeners = new Set<WorkListener>()
const literatureMetaListeners = new Set<WorkListener>()

/** Works of the Fachliteratur changed (#278); `deletedIds` names removed ones. */
export function notifyLiteratureChanged(deletedIds: readonly string[] = []): void {
  if (deletedIds.length > 0) informListeners(literatureDeletionListeners, deletedIds)
  enqueue('literature:changed', deletedIds)
}

/** Main process only, synchronous: removed works. */
export function onLiteratureDeleted(listener: DeletionListener): () => void {
  literatureDeletionListeners.add(listener)
  return () => literatureDeletionListeners.delete(listener)
}

/** A work has a newly published text. */
export function notifyLiteratureTextChanged(workId: string): void {
  informListeners(literatureTextListeners, workId)
}

/** Main process only, synchronous. */
export function onLiteratureTextChanged(listener: WorkListener): () => void {
  literatureTextListeners.add(listener)
  return () => literatureTextListeners.delete(listener)
}

/** Title, author or year of a work changed. */
export function notifyLiteratureMetaChanged(workId: string): void {
  informListeners(literatureMetaListeners, workId)
}

/** Main process only, synchronous. */
export function onLiteratureMetaChanged(listener: WorkListener): () => void {
  literatureMetaListeners.add(listener)
  return () => literatureMetaListeners.delete(listener)
}

/** «Zuletzt geöffnet» hat sich geändert (#213): geöffnet oder Aufnahme gestartet. */
export function notifyRecentChanged(): void {
  enqueue('recent:changed', [])
}

/** Nur für Tests: Empfänger ersetzen (null = Fenster). */
export function setChangeEventSenderForTests(sender: Sender | null): void {
  send = sender ?? sendToWindows
}
