import { ipcRenderer } from 'electron'
import type { SpeakerApi } from '../../shared/types/ipc/SpeakerApi'

/** Personen eines Patientendossiers und Sprecherzuordnungen (#257). */
export const speakerApi: SpeakerApi = {
  people: (dossierId) => ipcRenderer.invoke('speakers:people', { dossierId }),
  customRoles: () => ipcRenderer.invoke('speakers:customRoles'),
  addPerson: (dossierId, role) => ipcRenderer.invoke('speakers:addPerson', { dossierId, role }),
  changeRole: (personId, role) => ipcRenderer.invoke('speakers:changeRole', { personId, role }),
  removePerson: (personId) => ipcRenderer.invoke('speakers:removePerson', { personId }),
  view: (sessionId, dossierId) => ipcRenderer.invoke('speakers:view', { sessionId, dossierId }),
  names: (sessionIds, dossierId) => ipcRenderer.invoke('speakers:names', { sessionIds, dossierId }),
  assign: (input) => ipcRenderer.invoke('speakers:assign', input),
  swap: (sessionId, dossierId, speakerKeys) =>
    ipcRenderer.invoke('speakers:swap', { sessionId, dossierId, speakerKeys })
}
