import { ipcMain } from 'electron'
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
  NoteSaveSchema
} from '../../shared/validation/note-schemas'

// IPC für Notizen (#265).

type Service = Pick<
  NoteService,
  | 'list'
  | 'get'
  | 'create'
  | 'save'
  | 'assign'
  | 'unassign'
  | 'delete'
  | 'discardIfEmpty'
  | 'countFromSession'
>

type Pseudonymizer = Pick<NotePseudonymizationService, 'start' | 'cancel' | 'state'>

export function registerNoteHandlers(
  createService: () => Service = () => new NoteService(getDatabase()),
  pseudonymizer: () => Pseudonymizer = getNotePseudonymizationService
): void {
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
