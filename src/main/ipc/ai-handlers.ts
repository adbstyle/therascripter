import { ipcMain } from 'electron'
import { getAiRuntime, type AiRuntime } from '../ai/aiRuntime'
import { validateIpc } from '../utils/ipc-helpers'
import {
  AiAcceptSchema,
  AiDeclineSchema,
  AiRemoveSchema,
  AiSetUpSchema
} from '../../shared/validation/ai-schemas'

// IPC für KI-Verbindungen (#260).

type Service = Pick<AiRuntime, 'overview' | 'setUp' | 'remove' | 'accept' | 'decline'>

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
}
