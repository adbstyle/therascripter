import type { Clipboard } from 'electron'
import { rmSync } from 'fs'
import { mkdir, rm, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { pathToFileURL } from 'url'
import { getDataDir } from '../db/connection'

export type FileClipboard = Pick<Clipboard, 'clear' | 'writeBuffer'>

/**
 * Legt eine Markdown-Datei in die Zwischenablage (#246 Sitzung, #247
 * Patientendossier), wie Finder ⌘C eine Datei kopiert. Der Export-Ordner hält
 * nur die letzte Datei: er wird vor jedem Export und beim Start geleert. Er
 * liegt unter ~/.therascript (von Spotlight ausgeschlossen, mit der App
 * deinstalliert). In die Zwischenablage kommt nur die Datei-URL
 * (`public.file-url`) — Chromium (Claude) und Finder lesen sie, eine
 * Textfassung gibt es bewusst nicht (Ziel-Apps, die nur Text nehmen, erhalten
 * nichts).
 */
export async function putMarkdownFileOnClipboard(
  file: { fileName: string; markdown: string },
  exportDir: string,
  board: FileClipboard
): Promise<void> {
  if (basename(file.fileName) !== file.fileName) throw new Error('Ungültiger Dateiname')
  // Die Datei einer Sitzung verschwindet hier; ab jetzt darf deren Löschen den
  // Ordner nicht mehr leeren — der Aufrufer meldet eine neue Sitzung danach an.
  exportedSessionId = null
  await rm(exportDir, { recursive: true, force: true })
  await mkdir(exportDir, { recursive: true, mode: 0o700 })
  const filePath = join(exportDir, file.fileName)
  await writeFile(filePath, file.markdown, { encoding: 'utf8', mode: 0o600 })
  board.clear()
  board.writeBuffer('public.file-url', Buffer.from(pathToFileURL(filePath).href, 'utf8'))
}

/** Sitzung, aus der die Datei im Export-Ordner stammt; null bei einem Patientendossier. */
let exportedSessionId: string | null = null

export function setExportedSession(sessionId: string): void {
  exportedSessionId = sessionId
}

/** Löscht die Datei einer exportierten Sitzung zusammen mit der Sitzung (#202, #246). */
export function clearExportOfDeletedSessions(
  deletedIds: readonly string[],
  exportDir: string
): void {
  if (exportedSessionId === null || !deletedIds.includes(exportedSessionId)) return
  clearMarkdownExport(exportDir)
  exportedSessionId = null
}

/** Löscht die zuletzt exportierte Datei samt Ordner; Fehler nur ins Log. */
export function clearMarkdownExport(exportDir: string): void {
  try {
    rmSync(exportDir, { recursive: true, force: true })
  } catch (error) {
    console.error('Markdown-Export konnte nicht gelöscht werden:', error)
  }
}

/** Ordner der zuletzt exportierten Markdown-Datei. */
export function markdownExportDir(): string {
  return join(getDataDir(), 'export')
}
