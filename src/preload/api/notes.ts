import { ipcRenderer } from 'electron'
import type { NotesApi } from '../../shared/types/ipc/NotesApi'
import { NotesChangedSchema } from '../../shared/validation/change-event-schemas'
import { NotePseudonymizeStateSchema } from '../../shared/validation/note-schemas'
import { SKIP, createChannel } from './channelHub'

const onNotesChanged = createChannel('notes:changed', (raw) => {
  const parsed = NotesChangedSchema.safeParse(raw)
  return parsed.success ? parsed.data : SKIP
})

const onPseudonymizeState = createChannel('note:pseudonymizeState', (raw) => {
  const parsed = NotePseudonymizeStateSchema.safeParse(raw)
  return parsed.success ? parsed.data : SKIP
})

/** Notizen (#265). */
export const notesApi: NotesApi = {
  list: (dossierId) => ipcRenderer.invoke('note:list', { dossierId }),
  get: (noteId) => ipcRenderer.invoke('note:get', { noteId }),
  create: (input) => ipcRenderer.invoke('note:create', input ?? {}),
  save: (input) => ipcRenderer.invoke('note:save', input),
  setTitle: (noteId, title) => ipcRenderer.invoke('note:setTitle', { noteId, title }),
  assign: (noteId, dossierId) => ipcRenderer.invoke('note:assign', { noteId, dossierId }),
  unassign: (noteId, dossierId) => ipcRenderer.invoke('note:unassign', { noteId, dossierId }),
  delete: (noteId) => ipcRenderer.invoke('note:delete', { noteId }),
  discardIfEmpty: (noteId) => ipcRenderer.invoke('note:discardIfEmpty', { noteId }),
  countFromSession: (sessionId) => ipcRenderer.invoke('note:countFromSession', { sessionId }),
  exportMarkdownFile: (noteId, fileName, markdown) =>
    ipcRenderer.invoke('note:exportMarkdownFile', { noteId, fileName, markdown }),
  pseudonymize: (noteId) => ipcRenderer.invoke('note:pseudonymize', { noteId }),
  cancelPseudonymize: (noteId) => ipcRenderer.invoke('note:cancelPseudonymize', { noteId }),
  getPseudonymizeState: (noteId) => ipcRenderer.invoke('note:getPseudonymizeState', { noteId }),
  onPseudonymizeState: (callback) => onPseudonymizeState(callback),
  onChanged: (callback) => onNotesChanged(callback)
}
