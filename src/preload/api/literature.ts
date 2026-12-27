import { ipcRenderer } from 'electron'
import type { LiteratureApi } from '../../shared/types/ipc/LiteratureApi'
import { LiteratureChangedSchema } from '../../shared/validation/change-event-schemas'
import { LiteratureProgressSchema } from '../../shared/validation/literature-schemas'
import { SKIP, createChannel } from './channelHub'

const onLiteratureChanged = createChannel('literature:changed', (raw) => {
  const parsed = LiteratureChangedSchema.safeParse(raw)
  return parsed.success ? parsed.data : SKIP
})

const onLiteratureProgress = createChannel('literature:progress', (raw) => {
  const parsed = LiteratureProgressSchema.safeParse(raw)
  return parsed.success ? parsed.data : SKIP
})

/** Fachliteratur (#278). */
export const literatureApi: LiteratureApi = {
  list: () => ipcRenderer.invoke('literature:list'),
  get: (workId) => ipcRenderer.invoke('literature:get', { workId }),
  text: (workId) => ipcRenderer.invoke('literature:text', { workId }),
  showImportDialog: () => ipcRenderer.invoke('literature:showImportDialog'),
  import: (filePaths) => ipcRenderer.invoke('literature:import', { filePaths }),
  update: (workId, patch) => ipcRenderer.invoke('literature:update', { workId, patch }),
  openOriginal: (workId) => ipcRenderer.invoke('literature:openOriginal', { workId }),
  delete: (workId) => ipcRenderer.invoke('literature:delete', { workId }),
  retry: (workId) => ipcRenderer.invoke('literature:retry', { workId }),
  restartOcr: (workId) => ipcRenderer.invoke('literature:restartOcr', { workId }),
  link: (workId, target) => ipcRenderer.invoke('literature:link', { workId, target }),
  unlink: (workId, target) => ipcRenderer.invoke('literature:unlink', { workId, target }),
  listForDossier: (dossierId) => ipcRenderer.invoke('literature:listForDossier', { dossierId }),
  listForSession: (sessionId) => ipcRenderer.invoke('literature:listForSession', { sessionId }),
  onChanged: (callback) => onLiteratureChanged(callback),
  onProgress: (callback) => onLiteratureProgress(callback)
}
