import { ipcMain } from 'electron'
import { getAiRuntime, type AiRuntime } from '../ai/aiRuntime'
import { validateIpc } from '../utils/ipc-helpers'
import {
  AiAcceptSchema,
  AiAccessLogSchema,
  AiDeclineSchema,
  AiDeleteConnectionSchema,
  AiDeleteNoteSchema,
  AiNotesSchema,
  AiRemoveSchema,
  AiRenameSchema,
  AiSetRightsSchema,
  AiSetUpSchema
} from '../../shared/validation/ai-schemas'

// IPC für KI-Verbindungen (#260).

type Service = Pick<
  AiRuntime,
  | 'overview'
  | 'setUp'
  | 'remove'
  | 'accept'
  | 'decline'
  | 'rename'
  | 'setRights'
  | 'deleteConnection'
  | 'notes'
  | 'deleteNote'
  | 'accessLog'
>

export function registerAiHandlers(getService: () => Service = getAiRuntime): void {
  ipcMain.handle('ai:overview', () => getService().overview())
  ipcMain.handle('ai:setUp', (_event, args: unknown) => {
    const { client } = validateIpc(AiSetUpSchema, args, 'ai:setUp')
    return getService().setUp(client)
  })
  ipcMain.handle('ai:remove', (_event, args: unknown) => {
    const { client, confirmed } = validateIpc(AiRemoveSchema, args, 'ai:remove')
    return getService().remove(client, confirmed)
  })
  ipcMain.handle('ai:accept', (_event, args: unknown) => {
    const { requestId, name, rights } = validateIpc(AiAcceptSchema, args, 'ai:accept')
    return getService().accept(requestId, name, rights)
  })
  ipcMain.handle('ai:decline', (_event, args: unknown) => {
    const { requestId } = validateIpc(AiDeclineSchema, args, 'ai:decline')
    getService().decline(requestId)
  })
  ipcMain.handle('ai:rename', (_event, args: unknown) => {
    const { connectionId, name } = validateIpc(AiRenameSchema, args, 'ai:rename')
    return getService().rename(connectionId, name)
  })
  ipcMain.handle('ai:setRights', (_event, args: unknown) => {
    const { connectionId, rights } = validateIpc(AiSetRightsSchema, args, 'ai:setRights')
    return getService().setRights(connectionId, rights)
  })
  ipcMain.handle('ai:deleteConnection', (_event, args: unknown) => {
    const { connectionId } = validateIpc(AiDeleteConnectionSchema, args, 'ai:deleteConnection')
    getService().deleteConnection(connectionId)
  })
  ipcMain.handle('ai:notes', (_event, args: unknown) => {
    const target = validateIpc(AiNotesSchema, args, 'ai:notes')
    return getService().notes(target)
  })
  ipcMain.handle('ai:deleteNote', (_event, args: unknown) => {
    const { noteId } = validateIpc(AiDeleteNoteSchema, args, 'ai:deleteNote')
    getService().deleteNote(noteId)
  })
  ipcMain.handle('ai:accessLog', (_event, args: unknown) => {
    const { connectionId, before } = validateIpc(AiAccessLogSchema, args, 'ai:accessLog')
    return getService().accessLog(connectionId, before)
  })
}
