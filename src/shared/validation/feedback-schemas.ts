import { z } from 'zod'
import { FEEDBACK_KINDS, FEEDBACK_MAX_LENGTH } from '../constants/feedback'

/** `feedback:compose` — Empfänger, URL und technische Angaben kommen nie vom Renderer. */
export const FeedbackComposeSchema = z
  .object({
    kind: z.enum(FEEDBACK_KINDS.map((k) => k.id)),
    text: z.string().trim().min(1).max(FEEDBACK_MAX_LENGTH),
    includeTechnicalInfo: z.boolean()
  })
  .strict()

export type FeedbackComposeInput = z.infer<typeof FeedbackComposeSchema>
