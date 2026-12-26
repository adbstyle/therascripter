import { ipcRenderer } from 'electron'
import type { AiApi } from '../../shared/types/ipc/AiApi'
import { createChannel } from './channelHub'

const onAiChanged = createChannel('ai:changed', () => undefined)

/** KI-Verbindungen (#260). */
export const aiApi: AiApi = {
  overview: () => ipcRenderer.invoke('ai:overview'),
  setUp: (client) => ipcRenderer.invoke('ai:setUp', { client }),
  remove: (client, confirmed) => ipcRenderer.invoke('ai:remove', { client, confirmed }),
  accept: (requestId, name, rights) => ipcRenderer.invoke('ai:accept', { requestId, name, rights }),
  decline: (requestId) => ipcRenderer.invoke('ai:decline', { requestId }),
  rename: (connectionId, name) => ipcRenderer.invoke('ai:rename', { connectionId, name }),
  setRights: (connectionId, rights) => ipcRenderer.invoke('ai:setRights', { connectionId, rights }),
  deleteConnection: (connectionId) => ipcRenderer.invoke('ai:deleteConnection', { connectionId }),
  notes: (target) => ipcRenderer.invoke('ai:notes', target),
  deleteNote: (noteId) => ipcRenderer.invoke('ai:deleteNote', { noteId }),
  accessLog: (connectionId, before) => ipcRenderer.invoke('ai:accessLog', { connectionId, before }),
  onChanged: (callback) => onAiChanged(() => callback())
}
