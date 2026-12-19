import { clipboard, ipcMain } from 'electron'
import { rmSync } from 'fs'
import { mkdir, rm, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { pathToFileURL } from 'url'
import { getDataDir, getDatabase } from '../db/connection'
import { onSessionsDeleted } from '../services/ChangeEvents'
import { ReviewService } from '../services/ReviewService'
import {
  ReviewLoadSchema,
  ReviewSaveSchema,
  ReviewExportClipboardSchema,
  ReviewExportMarkdownFileSchema
} from '../../shared/validation/review-schemas'
import type { EntityMap } from '../../shared/types'

type FileClipboard = Pick<typeof clipboard, 'clear' | 'writeBuffer'>

/**
 * Issue #246 — legt eine Markdown-Datei in die Zwischenablage, wie Finder ⌘C
 * eine Datei kopiert. Der Export-Ordner hält nur die letzte Datei: er wird vor
 * jedem Export geleert, beim Start und wenn die exportierte Sitzung gelöscht
 * wird. Er liegt unter ~/.therascript (von Spotlight ausgeschlossen, mit der
 * App deinstalliert). In die Zwischenablage kommt nur
 * die Datei-URL (`public.file-url`) — Chromium (Claude) und Finder lesen sie,
 * eine Textfassung gibt es bewusst nicht (Ziel-Apps, die nur Text nehmen,
 * erhalten nichts).
 */
export async function exportMarkdownFileToClipboard(
  args: unknown,
  exportDir: string,
  board: FileClipboard
): Promise<string> {
  const { sessionId, fileName, markdown } = ReviewExportMarkdownFileSchema.parse(args)
  if (basename(fileName) !== fileName) throw new Error('Ungültiger Dateiname')
  await rm(exportDir, { recursive: true, force: true })
  await mkdir(exportDir, { recursive: true, mode: 0o700 })
  const filePath = join(exportDir, fileName)
  await writeFile(filePath, markdown, { encoding: 'utf8', mode: 0o600 })
  board.clear()
  board.writeBuffer('public.file-url', Buffer.from(pathToFileURL(filePath).href, 'utf8'))
  return sessionId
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

export function registerReviewHandlers(): void {
  // Die Datei lebt nur, solange sie gebraucht wird: nicht über einen Neustart
  // hinaus und nicht länger als die Sitzung, aus der sie stammt (#202).
  clearMarkdownExport(markdownExportDir())
  let exportedSessionId: string | null = null
  onSessionsDeleted((deletedIds) => {
    if (exportedSessionId !== null && deletedIds.includes(exportedSessionId)) {
      clearMarkdownExport(markdownExportDir())
      exportedSessionId = null
    }
  })

  ipcMain.handle('review:load', (_event, args: unknown) => {
    const { sessionId } = ReviewLoadSchema.parse(args)
    const service = new ReviewService(getDatabase())
    return service.load(sessionId)
  })

  ipcMain.handle('review:save', (_event, args: unknown) => {
    const { sessionId, document, entityMap } = ReviewSaveSchema.parse(args)
    const service = new ReviewService(getDatabase())
    service.save(sessionId, document, entityMap as EntityMap)
  })

  ipcMain.handle('review:exportClipboard', (_event, args: unknown) => {
    const { text } = ReviewExportClipboardSchema.parse(args)
    clipboard.writeText(text)
  })

  ipcMain.handle('review:exportMarkdownFile', async (_event, args: unknown) => {
    exportedSessionId = null
    exportedSessionId = await exportMarkdownFileToClipboard(args, markdownExportDir(), clipboard)
  })
}
