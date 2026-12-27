import { z } from 'zod'

export const MAX_TITLE_CHARS = 120
export const MAX_SUMMARY_CHARS = 2_000
/**
 * Gespeichert darf mehr sein: eine KI-Anwendung wird an ihrem Text mit
 * Platzhaltern gemessen (#263), der Wortlaut dahinter macht ihn länger. Die
 * Person muss so einen Text im Editor weiter bearbeiten können.
 */
export const MAX_STORED_TITLE_CHARS = 1_000
export const MAX_STORED_SUMMARY_CHARS = 20_000

export const SummaryGetInputSchema = z.object({
  sessionId: z.string().min(1)
})

/**
 * Push summary:changed (#168): Titel, Zusammenfassung oder Transkript wurden
 * ausserhalb des Editors geändert (Zusammenfassungsschritt, KI-Anwendung #263).
 */
export const SummaryChangedSchema = z.object({ sessionId: z.string().min(1) })

export const SummaryUpdateTitleInputSchema = z.object({
  sessionId: z.string().min(1),
  title: z.string().max(MAX_STORED_TITLE_CHARS)
})

export const SummaryUpdateTextInputSchema = z.object({
  sessionId: z.string().min(1),
  text: z.string().max(MAX_STORED_SUMMARY_CHARS)
})

export type SummaryGetInput = z.infer<typeof SummaryGetInputSchema>
export type SummaryUpdateTitleInput = z.infer<typeof SummaryUpdateTitleInputSchema>
export type SummaryUpdateTextInput = z.infer<typeof SummaryUpdateTextInputSchema>
