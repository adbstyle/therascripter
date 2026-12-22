import type { Clipboard } from 'electron'
import { rmSync } from 'fs'
import { mkdir, rm, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { pathToFileURL } from 'url'
import { getDataDir } from '../db/connection'

export type FileClipboard = Pick<Clipboard, 'clear' | 'writeBuffer'>

/** Woraus eine Datei besteht: wird eines davon gelöscht, geht die Datei mit (#202, #247). */
export interface ExportSources {
  sessionIds: readonly string[]
  dossierIds: readonly string[]
}

export interface MarkdownExport {
  fileName: string
  markdown: string
  sources: ExportSources
}

/** Quellen der Datei im Export-Ordner; null, wenn dort keine liegt. */
let exported: ExportSources | null = null

/** Ende der Warteschlange: alle Exporte teilen sich einen Ordner, also einer nach dem anderen. */
let queue: Promise<unknown> = Promise.resolve()

/**
 * Legt eine Markdown-Datei in die Zwischenablage (#246 Sitzung, #247
 * Patientendossier), wie Finder ⌘C eine Datei kopiert. Der Export-Ordner hält
 * nur die letzte Datei: er wird vor jedem Export geleert, beim Start und wenn
 * eine Sitzung oder ein Patientendossier aus der Datei gelöscht wird. Er
 * liegt unter ~/.therascript (von Spotlight ausgeschlossen, mit der App
 * deinstalliert). In die Zwischenablage kommt nur die Datei-URL
 * (`public.file-url`) — Chromium (Claude) und Finder lesen sie, eine
 * Textfassung gibt es bewusst nicht (Ziel-Apps, die nur Text nehmen, erhalten
 * nichts).
 *
 * `sourcesExist` fragt nach dem Schreiben die Datenbank: was während des
 * Exports gelöscht wurde, darf nicht als Datei zurückbleiben.
 */
export function putMarkdownFileOnClipboard(
  file: MarkdownExport,
  exportDir: string,
  board: FileClipboard,
  sourcesExist: (sources: ExportSources) => boolean
): Promise<void> {
  const run = queue.then(() => write(file, exportDir, board, sourcesExist))
  queue = run.catch(() => undefined)
  return run
}

async function write(
  { fileName, markdown, sources }: MarkdownExport,
  exportDir: string,
  board: FileClipboard,
  sourcesExist: (sources: ExportSources) => boolean
): Promise<void> {
  if (basename(fileName) !== fileName) throw new Error('Ungültiger Dateiname')
  await rm(exportDir, { recursive: true, force: true })
  exported = null
  await mkdir(exportDir, { recursive: true, mode: 0o700 })
  const filePath = join(exportDir, fileName)
  await writeFile(filePath, markdown, { encoding: 'utf8', mode: 0o600 })
  // Ab hier synchron: zwischen Prüfung und Anmeldung kann nichts gelöscht werden
  if (!sourcesExist(sources)) {
    clearMarkdownExport(exportDir)
    throw new Error('Während des Exports gelöscht')
  }
  exported = sources
  board.clear()
  board.writeBuffer('public.file-url', Buffer.from(pathToFileURL(filePath).href, 'utf8'))
}

/** Löscht die Datei, wenn eine Sitzung oder ein Patientendossier daraus gelöscht wurde. */
export function clearExportOfDeleted(
  kind: keyof ExportSources,
  deletedIds: readonly string[],
  exportDir: string
): void {
  if (!exported?.[kind].some((id) => deletedIds.includes(id))) return
  clearMarkdownExport(exportDir)
  exported = null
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
