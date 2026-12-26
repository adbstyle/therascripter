import { ipcRenderer } from 'electron'
import type { NotesApi } from '../../shared/types/ipc/NotesApi'
import { NotesChangedSchema } from '../../shared/validation/change-event-schemas'
import { SKIP, createChannel } from './channelHub'

const onNotesChanged = createChannel('notes:changed', (raw) => {
  const parsed = NotesChangedSchema.safeParse(raw)
  return parsed.success ? parsed.data : SKIP
})

/** Notizen (#265). */
export const notesApi: NotesApi = {
  list: (dossierId) => ipcRenderer.invoke('note:list', { dossierId }),
  get: (noteId) => ipcRenderer.invoke('note:get', { noteId }),
  create: (input) => ipcRenderer.invoke('note:create', input ?? {}),
  save: (input) => ipcRenderer.invoke('note:save', input),
  assign: (noteId, dossierId) => ipcRenderer.invoke('note:assign', { noteId, dossierId }),
  unassign: (noteId, dossierId) => ipcRenderer.invoke('note:unassign', { noteId, dossierId }),
  delete: (noteId) => ipcRenderer.invoke('note:delete', { noteId }),
  discardIfEmpty: (noteId) => ipcRenderer.invoke('note:discardIfEmpty', { noteId }),
  countFromSession: (sessionId) => ipcRenderer.invoke('note:countFromSession', { sessionId }),
  onChanged: (callback) => onNotesChanged(callback)
}
