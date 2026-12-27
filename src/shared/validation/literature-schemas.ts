import { z } from 'zod'
import {
  MAX_LITERATURE_IMPORT_FILES,
  MAX_LITERATURE_META_CHARS,
  MAX_LITERATURE_YEAR,
  MIN_LITERATURE_YEAR
} from '../literature-config'
import { DossierIdSchema, SessionIdSchema } from './dossier-schemas'

/** Arguments of the `literature:*` channels and the progress push (Epic #193). */

export const LiteratureWorkIdSchema = z.string().min(1).max(64)
const WorkId = LiteratureWorkIdSchema

/** get, text, openOriginal, delete, retry, restartOcr. */
export const LiteratureIdSchema = z.object({ workId: WorkId }).strict()

export const LiteratureImportSchema = z
  .object({
    filePaths: z.array(z.string().min(1).max(4096)).min(1).max(MAX_LITERATURE_IMPORT_FILES)
  })
  .strict()

export const LiteratureUpdateSchema = z
  .object({
    workId: WorkId,
    patch: z
      .object({
        title: z.string().max(MAX_LITERATURE_META_CHARS).optional(),
        author: z.string().max(MAX_LITERATURE_META_CHARS).optional(),
        year: z
          .number()
          .int()
          .min(MIN_LITERATURE_YEAR)
          .max(MAX_LITERATURE_YEAR)
          .nullable()
          .optional()
      })
      .strict()
      .refine((patch) => Object.values(patch).some((value) => value !== undefined))
  })
  .strict()

/** link, unlink. */
export const LiteratureLinkSchema = z
  .object({
    workId: WorkId,
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('dossier'), id: DossierIdSchema }).strict(),
      z.object({ kind: z.literal('session'), id: SessionIdSchema }).strict()
    ])
  })
  .strict()

export const LiteratureForDossierSchema = z.object({ dossierId: DossierIdSchema }).strict()
export const LiteratureForSessionSchema = z.object({ sessionId: SessionIdSchema }).strict()

/** Push `literature:progress`. */
export const LiteratureProgressSchema = z
  .object({
    workId: WorkId,
    phase: z.enum(['text', 'ocr']),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative()
  })
  .strict()
