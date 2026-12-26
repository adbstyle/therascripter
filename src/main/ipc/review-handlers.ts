import { clipboard, ipcMain } from 'electron'
import { getDatabase } from '../db/connection'
import {
  onDossiersDeleted,
  onExportOutdated,
  onNotesDeleted,
  onSessionsDeleted
} from '../services/ChangeEvents'
import {
  clearExportOfDeleted,
  clearMarkdownExport,
  markdownExportDir,
  putMarkdownFileOnClipboard,
  type FileClipboard
} from '../services/MarkdownExport'
import { ReviewService } from '../services/ReviewService'
import { SessionDossierService } from '../services/SessionDossierService'
import {
  ReviewLoadSchema,
  ReviewSaveSchema,
  ReviewExportClipboardSchema,
  ReviewExportMarkdownFileSchema
} from '../../shared/validation/review-schemas'
import type { EntityMap } from '../../shared/types'

/**
 * Issue #246 — eine Sitzung als Markdown-Datei in die Zwischenablage. Die Datei
 * enthält auch Stammdaten der zugeordneten Patientendossiers und gehört deshalb
 * auch zu ihnen.
 */
export async function exportMarkdownFileToClipboard(
  args: unknown,
  assignments: Pick<SessionDossierService, 'listForSession' | 'exportSourcesExist'>,
  exportDir: string,
  board: FileClipboard
): Promise<void> {
  const { sessionId, fileName, markdown } = ReviewExportMarkdownFileSchema.parse(args)
  const dossierIds = assignments.listForSession(sessionId).map((dossier) => dossier.id)
  await putMarkdownFileOnClipboard(
    { fileName, markdown, sources: { sessionIds: [sessionId], dossierIds, noteIds: [] } },
    exportDir,
    board,
    (sources) => assignments.exportSourcesExist(sources)
  )
}

export function registerReviewHandlers(): void {
  // Die Datei lebt nur, solange sie gebraucht wird: nicht über einen Neustart
  // hinaus und nicht länger als die Sitzungen und Patientendossiers (#202) und
  // die Rollen und Zuordnungen (#257) darin.
  clearMarkdownExport(markdownExportDir())
  onSessionsDeleted((ids) => clearExportOfDeleted('sessionIds', ids, markdownExportDir()))
  onDossiersDeleted((ids) => clearExportOfDeleted('dossierIds', ids, markdownExportDir()))
  onNotesDeleted((ids) => clearExportOfDeleted('noteIds', ids, markdownExportDir()))
  onExportOutdated((kind, ids) => clearExportOfDeleted(kind, ids, markdownExportDir()))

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
    await exportMarkdownFileToClipboard(
      args,
      new SessionDossierService(getDatabase()),
      markdownExportDir(),
      clipboard
    )
  })
}
