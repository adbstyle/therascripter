import { ipcMain } from 'electron'
import { getDatabase } from '../db/connection'
import { DossierPeopleService } from '../services/DossierPeopleService'
import { SessionSpeakerService } from '../services/SessionSpeakerService'
import { validateIpc } from '../utils/ipc-helpers'
import { DossierIdInputSchema } from '../../shared/validation/dossier-schemas'
import {
  PersonAddSchema,
  PersonIdInputSchema,
  PersonRoleSchema,
  SpeakerAssignSchema,
  SpeakerNamesInputSchema,
  SpeakerSwapSchema,
  SpeakerViewInputSchema
} from '../../shared/validation/speaker-schemas'
import type {
  DossierPerson,
  PersonResult,
  RemovePersonResult,
  SpeakerNames,
  SpeakerResult,
  SpeakerView
} from '../../shared/types/Speakers'

// IPC für Personen eines Patientendossiers und Sprecherzuordnungen (#257).

type PeopleService = Pick<
  DossierPeopleService,
  'list' | 'customRoles' | 'add' | 'changeRole' | 'remove'
>
type SpeakerService = Pick<SessionSpeakerService, 'view' | 'names' | 'assign' | 'swap'>

export function handleSpeakersPeople(service: PeopleService, args: unknown): DossierPerson[] {
  const { dossierId } = validateIpc(DossierIdInputSchema, args, 'speakers:people')
  return service.list(dossierId)
}

export function handleSpeakersCustomRoles(service: PeopleService): string[] {
  return service.customRoles()
}

export function handleSpeakersAddPerson(service: PeopleService, args: unknown): PersonResult {
  const { dossierId, role } = validateIpc(PersonAddSchema, args, 'speakers:addPerson')
  return service.add(dossierId, role)
}

export function handleSpeakersChangeRole(service: PeopleService, args: unknown): PersonResult {
  const { personId, role } = validateIpc(PersonRoleSchema, args, 'speakers:changeRole')
  return service.changeRole(personId, role)
}

export function handleSpeakersRemovePerson(
  service: PeopleService,
  args: unknown
): RemovePersonResult {
  const { personId } = validateIpc(PersonIdInputSchema, args, 'speakers:removePerson')
  return service.remove(personId)
}

export function handleSpeakersView(service: SpeakerService, args: unknown): SpeakerView {
  const { sessionId, dossierId } = validateIpc(SpeakerViewInputSchema, args, 'speakers:view')
  return service.view(sessionId, dossierId)
}

export function handleSpeakersNames(
  service: SpeakerService,
  args: unknown
): Record<string, SpeakerNames> {
  const { sessionIds, dossierId } = validateIpc(SpeakerNamesInputSchema, args, 'speakers:names')
  return service.names(sessionIds, dossierId)
}

export function handleSpeakersAssign(service: SpeakerService, args: unknown): SpeakerResult {
  return service.assign(validateIpc(SpeakerAssignSchema, args, 'speakers:assign'))
}

export function handleSpeakersSwap(service: SpeakerService, args: unknown): SpeakerResult {
  return service.swap(validateIpc(SpeakerSwapSchema, args, 'speakers:swap'))
}

export function registerSpeakerHandlers(
  createServices: () => { people: PeopleService; speakers: SpeakerService } = () => {
    const db = getDatabase()
    return { people: new DossierPeopleService(db), speakers: new SessionSpeakerService(db) }
  }
): void {
  ipcMain.handle('speakers:people', (_event, args: unknown) =>
    handleSpeakersPeople(createServices().people, args)
  )
  ipcMain.handle('speakers:customRoles', () => handleSpeakersCustomRoles(createServices().people))
  ipcMain.handle('speakers:addPerson', (_event, args: unknown) =>
    handleSpeakersAddPerson(createServices().people, args)
  )
  ipcMain.handle('speakers:changeRole', (_event, args: unknown) =>
    handleSpeakersChangeRole(createServices().people, args)
  )
  ipcMain.handle('speakers:removePerson', (_event, args: unknown) =>
    handleSpeakersRemovePerson(createServices().people, args)
  )
  ipcMain.handle('speakers:view', (_event, args: unknown) =>
    handleSpeakersView(createServices().speakers, args)
  )
  ipcMain.handle('speakers:names', (_event, args: unknown) =>
    handleSpeakersNames(createServices().speakers, args)
  )
  ipcMain.handle('speakers:assign', (_event, args: unknown) =>
    handleSpeakersAssign(createServices().speakers, args)
  )
  ipcMain.handle('speakers:swap', (_event, args: unknown) =>
    handleSpeakersSwap(createServices().speakers, args)
  )
}
