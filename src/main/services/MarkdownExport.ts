import type { Clipboard } from 'electron'
import { randomUUID } from 'crypto'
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
 * Jeder Export liegt in einem eigenen Unterordner mit zufälligem Namen: die
 * Dateinamen sind neutral und wiederholen sich, und ein alter Verweis (z. B.
 * aus einem Zwischenablage-Verlauf) darf nie auf die Datei einer anderen
 * Person zeigen, sondern muss ins Leere gehen.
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
  const fileDir = join(exportDir, randomUUID())
  const filePath = join(fileDir, fileName)
  try {
    await mkdir(fileDir, { recursive: true, mode: 0o700 })
    await writeFile(filePath, markdown, { encoding: 'utf8', mode: 0o600 })
    // Ab hier synchron: zwischen Prüfung und Anmeldung kann nichts gelöscht werden
    if (!sourcesExist(sources)) throw new Error('Während des Exports gelöscht')
  } catch (error) {
    // Auch eine halb geschriebene Datei (Datenträger voll) enthält Patientendaten
    clearMarkdownExport(exportDir)
    throw error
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
