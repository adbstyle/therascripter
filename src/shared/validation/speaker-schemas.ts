import { z } from 'zod'
import { DossierIdSchema, SessionIdSchema } from './dossier-schemas'

// IPC-Schemas für Personen eines Patientendossiers und Sprecherzuordnungen (#257).

export const MAX_SPEAKER_KEY_LENGTH = 20
export const MAX_SPEAKER_KEYS = 50
export const MAX_SPEAKER_NAME_SESSIONS = 500

/** Keine UUID-Prüfung: Klient:in 1 bestehender Dossiers hat 32 Hex-Zeichen (Migration 022). */
export const PersonIdSchema = z.string().min(1).max(64)

/** Nur eine Obergrenze; was eine gültige Rolle ist, meldet der Dienst als `invalid-role`. */
const RoleInputSchema = z.string().max(200)

const SpeakerKeySchema = z.string().min(1).max(MAX_SPEAKER_KEY_LENGTH)

export const PersonAddSchema = z
  .object({ dossierId: DossierIdSchema, role: RoleInputSchema })
  .strict()

export const PersonRoleSchema = z
  .object({ personId: PersonIdSchema, role: RoleInputSchema })
  .strict()

export const PersonIdInputSchema = z.object({ personId: PersonIdSchema }).strict()

export const SpeakerViewInputSchema = z
  .object({ sessionId: SessionIdSchema, dossierId: DossierIdSchema.optional() })
  .strict()

export const SpeakerNamesInputSchema = z
  .object({
    sessionIds: z.array(SessionIdSchema).max(MAX_SPEAKER_NAME_SESSIONS),
    dossierId: DossierIdSchema.optional()
  })
  .strict()

const SpeakerTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self') }).strict(),
  z.object({ kind: z.literal('person'), personId: PersonIdSchema }).strict(),
  z.object({ kind: z.literal('newPerson'), role: RoleInputSchema }).strict(),
  z.object({ kind: z.literal('none') }).strict()
])

export const SpeakerAssignSchema = z
  .object({
    sessionId: SessionIdSchema,
    dossierId: DossierIdSchema.nullable(),
    speakerKey: SpeakerKeySchema,
    speakerKeys: z.array(SpeakerKeySchema).max(MAX_SPEAKER_KEYS),
    target: SpeakerTargetSchema
  })
  .strict()

export const SpeakerSwapSchema = z
  .object({
    sessionId: SessionIdSchema,
    dossierId: DossierIdSchema,
    speakerKeys: z.tuple([SpeakerKeySchema, SpeakerKeySchema])
  })
  .strict()
