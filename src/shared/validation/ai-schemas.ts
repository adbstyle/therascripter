import { z } from 'zod'
import { AI_CLIENT_KEYS } from '../ai/clients'
import { hasControlChars, isBlankDossierText } from '../utils/dossier-normalize'
import { DossierIdSchema, SessionIdSchema } from './dossier-schemas'

export const MAX_AI_CONNECTION_NAME_LENGTH = 60

export const AiClientKeySchema = z.enum(AI_CLIENT_KEYS)

export const AiConnectionNameSchema = z
  .string()
  .max(MAX_AI_CONNECTION_NAME_LENGTH)
  .refine((s) => !hasControlChars(s), { message: 'Name enthält Steuerzeichen' })
  .refine((s) => !isBlankDossierText(s), { message: 'Name darf nicht leer sein' })

export const AiDossierRightsSchema = z
  .array(z.object({ dossierId: DossierIdSchema, right: z.enum(['read', 'write']) }).strict())
  .max(10_000)

export const AiSetUpSchema = z.object({ client: AiClientKeySchema }).strict()
export const AiRemoveSchema = z
  .object({ client: AiClientKeySchema, confirmed: z.boolean() })
  .strict()
export const AiAcceptSchema = z
  .object({
    requestId: z.string().min(1).max(64),
    name: AiConnectionNameSchema,
    rights: AiDossierRightsSchema
  })
  .strict()
export const AiDeclineSchema = z.object({ requestId: z.string().min(1).max(64) }).strict()

const connectionId = z.string().min(1).max(64)

export const AiRenameSchema = z.object({ connectionId, name: AiConnectionNameSchema }).strict()
export const AiSetRightsSchema = z.object({ connectionId, rights: AiDossierRightsSchema }).strict()
export const AiDeleteConnectionSchema = z.object({ connectionId }).strict()

/** Zugriffsprotokoll (#266); `before`: die ID, ab der ältere Zugriffe folgen. */
export const AiAccessLogSchema = z
  .object({ connectionId, before: z.number().int().positive().nullable() })
  .strict()

/** KI-Notizen (#265). */
export const MAX_AI_NOTE_CHARS = 10_000
export const MAX_AI_NOTE_LINKS = 50

export const AiNotesSchema = z.union([
  z.object({ sessionId: SessionIdSchema }).strict(),
  z.object({ dossierId: DossierIdSchema }).strict()
])
export const AiDeleteNoteSchema = z.object({ noteId: z.string().min(1).max(64) }).strict()
