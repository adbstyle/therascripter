import type { Clipboard } from 'electron'
import { randomUUID } from 'crypto'
import { rmSync } from 'fs'
import { mkdir, rm, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { pathToFileURL } from 'url'
import { getDataDir } from '../db/connection'

export type FileClipboard = Pick<Clipboard, 'clear' | 'writeBuffer'>

/**
 * Woraus eine Datei besteht: wird eines davon gelöscht oder etwas darin entfernt
 * bzw. ersetzt, geht die Datei mit (#202, #247, #257).
 */
export interface ExportSources {
  sessionIds: readonly string[]
  dossierIds: readonly string[]
  noteIds: readonly string[]
}

export interface MarkdownExport {
  fileName: string
  markdown: string
  sources: ExportSources
}

/** Quellen der Datei im Export-Ordner; null, wenn dort keine liegt. */
let exported: ExportSources | null = null

/** Quellen angeforderter Exporte, deren Datei noch nicht liegt. */
const running = new Set<ExportSources>()

/** Ende der Warteschlange: alle Exporte teilen sich einen Ordner, also einer nach dem anderen. */
let queue: Promise<unknown> = Promise.resolve()

/**
 * Legt eine Markdown-Datei in die Zwischenablage (#246 Sitzung, #247
 * Patientendossier, Notiz), wie Finder ⌘C eine Datei kopiert. Der Export-Ordner hält
 * nur die letzte Datei: er wird vor jedem Export geleert, beim Start und wenn
 * eine Sitzung, ein Patientendossier oder eine Notiz aus der Datei gelöscht
 * oder etwas darin (Rolle, Zuordnung, Text einer Notiz durch Pseudonymisierung oder
 * KI-Anwendung) entfernt oder ersetzt wird. Er liegt unter
 * ~/.therascript (von Spotlight ausgeschlossen, mit der App deinstalliert). In
 * die Zwischenablage kommt nur die Datei-URL (`public.file-url`) — Chromium
 * (Claude) und Finder lesen sie, eine Textfassung gibt es bewusst nicht
 * (Ziel-Apps, die nur Text nehmen, erhalten nichts).
 *
 * Jeder Export liegt in einem eigenen Unterordner mit zufälligem Namen: die
 * Dateinamen sind neutral und wiederholen sich, und ein alter Verweis (z. B.
 * aus einem Zwischenablage-Verlauf) darf nie auf die Datei einer anderen
 * Person zeigen, sondern muss ins Leere gehen.
 *
 * `sourcesExist` fragt nach dem Schreiben die Datenbank: was während des
 * Exports gelöscht wurde, darf nicht als Datei zurückbleiben. Entfernte oder
 * ersetzte Rollen und Zuordnungen meldet `clearExportOfDeleted`.
 */
export function putMarkdownFileOnClipboard(
  file: MarkdownExport,
  exportDir: string,
  board: FileClipboard,
  sourcesExist: (sources: ExportSources) => boolean
): Promise<void> {
  running.add(file.sources)
  const run = queue
    .then(() => write(file, exportDir, board, sourcesExist))
    .finally(() => running.delete(file.sources))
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
    if (!running.has(sources) || !sourcesExist(sources)) {
      throw new Error('Während des Exports gelöscht oder geändert')
    }
  } catch (error) {
    // Auch eine halb geschriebene Datei (Datenträger voll) enthält Patientendaten
    clearMarkdownExport(exportDir)
    throw error
  }
  exported = sources
  board.clear()
  board.writeBuffer('public.file-url', Buffer.from(pathToFileURL(filePath).href, 'utf8'))
}

/**
 * Löscht die Datei, wenn eine Sitzung oder ein Patientendossier daraus gelöscht
 * wurde oder nicht mehr stimmt; ein laufender Export davon scheitert.
 */
export function clearExportOfDeleted(
  kind: keyof ExportSources,
  deletedIds: readonly string[],
  exportDir: string
): void {
  const affected = (sources: ExportSources): boolean =>
    sources[kind].some((id) => deletedIds.includes(id))
  for (const sources of running) if (affected(sources)) running.delete(sources)
  if (!exported || !affected(exported)) return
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
