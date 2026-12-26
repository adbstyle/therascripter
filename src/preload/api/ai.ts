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
  onChanged: (callback) => onAiChanged(() => callback())
}
