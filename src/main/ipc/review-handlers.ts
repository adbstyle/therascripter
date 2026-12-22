import { clipboard, ipcMain } from 'electron'
import { getDatabase } from '../db/connection'
import { onSessionsDeleted } from '../services/ChangeEvents'
import {
  clearExportOfDeletedSessions,
  clearMarkdownExport,
  markdownExportDir,
  putMarkdownFileOnClipboard,
  setExportedSession,
  type FileClipboard
} from '../services/MarkdownExport'
import { ReviewService } from '../services/ReviewService'
import {
  ReviewLoadSchema,
  ReviewSaveSchema,
  ReviewExportClipboardSchema,
  ReviewExportMarkdownFileSchema
} from '../../shared/validation/review-schemas'
import type { EntityMap } from '../../shared/types'

/** Issue #246 — eine Sitzung als Markdown-Datei in die Zwischenablage. */
export async function exportMarkdownFileToClipboard(
  args: unknown,
  exportDir: string,
  board: FileClipboard
): Promise<void> {
  const { sessionId, fileName, markdown } = ReviewExportMarkdownFileSchema.parse(args)
  await putMarkdownFileOnClipboard({ fileName, markdown }, exportDir, board)
  setExportedSession(sessionId)
}

export function registerReviewHandlers(): void {
  // Die Datei lebt nur, solange sie gebraucht wird: nicht über einen Neustart
  // hinaus und nicht länger als die Sitzung, aus der sie stammt (#202).
  clearMarkdownExport(markdownExportDir())
  onSessionsDeleted((deletedIds) => clearExportOfDeletedSessions(deletedIds, markdownExportDir()))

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
    await exportMarkdownFileToClipboard(args, markdownExportDir(), clipboard)
  })
}
