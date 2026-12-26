import { z } from 'zod'
import { DossierIdSchema, SessionIdSchema } from './dossier-schemas'

/** Textgrenze einer Notiz für USER und KI-Anwendung (#265). */
export const MAX_NOTE_CHARS = 20_000
/** Höchstzahl IDs je Liste beim Ablegen durch eine KI-Anwendung. */
export const MAX_AI_NOTE_LINKS = 50
/**
 * Grenze am IPC: Wiederhergestellter Klartext darf über MAX_NOTE_CHARS liegen;
 * ob der Text länger werden darf, entscheidet NoteService.
 */
const MAX_NOTE_IPC_CHARS = 200_000

const NoteId = z.string().min(1).max(64)

export const NoteListSchema = z.object({ dossierId: DossierIdSchema.optional() }).strict()
export const NoteIdSchema = z.object({ noteId: NoteId }).strict()
export const NoteCreateSchema = z.object({ dossierId: DossierIdSchema.optional() }).strict()
export const NoteSaveSchema = z
  .object({
    id: NoteId,
    text: z.string().max(MAX_NOTE_IPC_CHARS),
    baseRev: z.number().int().min(0),
    force: z.boolean().optional()
  })
  .strict()
export const NoteAssignmentSchema = z
  .object({ noteId: NoteId, dossierId: DossierIdSchema })
  .strict()
export const NoteCountFromSessionSchema = z.object({ sessionId: SessionIdSchema }).strict()
