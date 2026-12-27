import { clipboard, ipcMain } from 'electron'
import {
  markdownExportDir,
  putMarkdownFileOnClipboard,
  type FileClipboard
} from '../services/MarkdownExport'
import { SessionDossierService } from '../services/SessionDossierService'
import { NoteExportMarkdownFileSchema } from '../../shared/validation/review-schemas'
import { getDatabase } from '../db/connection'
import { NoteService } from '../services/NoteService'
import { getNotePseudonymizationService } from '../services/NotePseudonymizationService'
import type { NotePseudonymizationService } from '../services/NotePseudonymizationService'
import { validateIpc } from '../utils/ipc-helpers'
import {
  NoteAssignmentSchema,
  NoteCountFromSessionSchema,
  NoteCreateSchema,
  NoteIdSchema,
  NoteListSchema,
  NoteSaveSchema,
  NoteSetTitleSchema
} from '../../shared/validation/note-schemas'

// IPC für Notizen (#265).

type Service = Pick<
  NoteService,
  | 'list'
  | 'get'
  | 'create'
  | 'save'
  | 'setTitle'
  | 'assign'
  | 'unassign'
  | 'delete'
  | 'discardIfEmpty'
  | 'countFromSession'
>

type Pseudonymizer = Pick<NotePseudonymizationService, 'start' | 'cancel' | 'state'>

/**
 * Eine Notiz als Markdown-Datei in die Zwischenablage; die Datei enthält auch
 * Stammdaten ihrer Patientendossiers und gehört deshalb auch zu ihnen.
 */
export async function exportNoteMarkdownFileToClipboard(
  args: unknown,
  notes: Pick<NoteService, 'get'>,
  dossiers: Pick<SessionDossierService, 'exportSourcesExist'>,
  exportDir: string,
  board: FileClipboard
): Promise<void> {
  const { noteId, fileName, markdown } = NoteExportMarkdownFileSchema.parse(args)
  const dossierIds = notes.get(noteId)?.dossiers.map((dossier) => dossier.id) ?? []
  await putMarkdownFileOnClipboard(
    { fileName, markdown, sources: { sessionIds: [], dossierIds, noteIds: [noteId] } },
    exportDir,
    board,
    (sources) => notes.get(noteId) !== null && dossiers.exportSourcesExist(sources)
  )
}

export function registerNoteHandlers(
  createService: () => Service = () => new NoteService(getDatabase()),
  pseudonymizer: () => Pseudonymizer = getNotePseudonymizationService
): void {
  ipcMain.handle('note:exportMarkdownFile', (_event, args: unknown) =>
    exportNoteMarkdownFileToClipboard(
      args,
      createService(),
      new SessionDossierService(getDatabase()),
      markdownExportDir(),
      clipboard
    )
  )
  ipcMain.handle('note:pseudonymize', (_event, args: unknown) =>
    pseudonymizer().start(validateIpc(NoteIdSchema, args, 'note:pseudonymize').noteId)
  )
  ipcMain.handle('note:cancelPseudonymize', (_event, args: unknown) => {
    pseudonymizer().cancel(validateIpc(NoteIdSchema, args, 'note:cancelPseudonymize').noteId)
  })
  ipcMain.handle('note:getPseudonymizeState', (_event, args: unknown) =>
    pseudonymizer().state(validateIpc(NoteIdSchema, args, 'note:getPseudonymizeState').noteId)
  )
  ipcMain.handle('note:list', (_event, args: unknown) =>
    createService().list(validateIpc(NoteListSchema, args, 'note:list').dossierId)
  )
  ipcMain.handle('note:get', (_event, args: unknown) =>
    createService().get(validateIpc(NoteIdSchema, args, 'note:get').noteId)
  )
  ipcMain.handle('note:create', (_event, args: unknown) =>
    createService().create(validateIpc(NoteCreateSchema, args, 'note:create').dossierId)
  )
  ipcMain.handle('note:save', (_event, args: unknown) =>
    createService().save(validateIpc(NoteSaveSchema, args, 'note:save'))
  )
  ipcMain.handle('note:setTitle', (_event, args: unknown) => {
    const { noteId, title } = validateIpc(NoteSetTitleSchema, args, 'note:setTitle')
    return createService().setTitle(noteId, title)
  })
  ipcMain.handle('note:assign', (_event, args: unknown) => {
    const { noteId, dossierId } = validateIpc(NoteAssignmentSchema, args, 'note:assign')
    return createService().assign(noteId, dossierId)
  })
  ipcMain.handle('note:unassign', (_event, args: unknown) => {
    const { noteId, dossierId } = validateIpc(NoteAssignmentSchema, args, 'note:unassign')
    return createService().unassign(noteId, dossierId)
  })
  ipcMain.handle('note:delete', (_event, args: unknown) => {
    createService().delete(validateIpc(NoteIdSchema, args, 'note:delete').noteId)
  })
  ipcMain.handle('note:discardIfEmpty', (_event, args: unknown) =>
    createService().discardIfEmpty(validateIpc(NoteIdSchema, args, 'note:discardIfEmpty').noteId)
  )
  ipcMain.handle('note:countFromSession', (_event, args: unknown) => {
    const { sessionId } = validateIpc(NoteCountFromSessionSchema, args, 'note:countFromSession')
    return createService().countFromSession(sessionId)
  })
}
