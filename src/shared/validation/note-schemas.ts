import { z } from 'zod'
import { DossierIdSchema, SessionIdSchema } from './dossier-schemas'
import { EntityMapSchema } from './review-schemas'
import { MAX_STORED_TITLE_CHARS } from './summary-schemas'
import { PLACEHOLDER_TYPES } from '../utils/noteDocument'
import type { PlaceholderType } from '../types/EntityMap'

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
export const NoteSetTitleSchema = z
  .object({ noteId: NoteId, title: z.string().max(MAX_STORED_TITLE_CHARS) })
  .strict()
export const NoteCreateSchema = z.object({ dossierId: DossierIdSchema.optional() }).strict()
const NoteChipSchema = z
  .object({
    type: z.literal('placeholderChip'),
    attrs: z
      .object({
        entityId: z.string().min(1).max(64),
        type: z.enum(PLACEHOLDER_TYPES as [PlaceholderType, ...PlaceholderType[]]),
        number: z.number().int().min(0),
        source: z.enum(['ner', 'blocklist', 'manual']),
        original: z.string().min(1).max(MAX_NOTE_IPC_CHARS)
      })
      .strict()
  })
  .strict()

/** Nur Absätze, Text und Platzhalter. */
const NoteDocumentSchema = z
  .object({
    type: z.literal('doc'),
    content: z
      .array(
        z
          .object({
            type: z.literal('paragraph'),
            content: z
              .array(
                z.union([
                  z
                    .object({
                      type: z.literal('text'),
                      text: z.string().max(MAX_NOTE_IPC_CHARS)
                    })
                    .strict(),
                  NoteChipSchema
                ])
              )
              .max(MAX_NOTE_IPC_CHARS)
              .default([])
          })
          .strict()
      )
      .max(MAX_NOTE_IPC_CHARS)
  })
  .strict()

const noteSaveBase = {
  id: NoteId,
  baseRev: z.number().int().min(0),
  force: z.boolean().optional()
}

export const NoteSaveSchema = z.union([
  z.object({ ...noteSaveBase, text: z.string().max(MAX_NOTE_IPC_CHARS) }).strict(),
  z.object({ ...noteSaveBase, document: NoteDocumentSchema, entityMap: EntityMapSchema }).strict()
])
export const NotePseudonymizeStateSchema = z.object({
  noteId: z.string(),
  state: z.enum(['idle', 'waiting', 'running', 'done', 'failed']),
  progress: z.number(),
  waitingFor: z.enum(['recording', 'processing']).optional(),
  count: z.number().optional(),
  added: z.number().optional(),
  textChanged: z.boolean().optional(),
  reason: z.enum(['failed', 'tool-blocked']).optional()
})
export const NoteAssignmentSchema = z
  .object({ noteId: NoteId, dossierId: DossierIdSchema })
  .strict()
export const NoteCountFromSessionSchema = z.object({ sessionId: SessionIdSchema }).strict()
