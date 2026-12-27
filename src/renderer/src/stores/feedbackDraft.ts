/**
 * Entwurf der Feedback-Nachricht. Nur im Speicher des Renderers: er übersteht
 * das Schliessen des Fensters und endet mit der App. Nie loggen oder speichern.
 */
import type { FeedbackComposeInput } from '../../../shared/validation/feedback-schemas'
import { createValueStore } from '../utils/valueStore'

const INITIAL: FeedbackComposeInput = { kind: 'problem', text: '', includeTechnicalInfo: true }

export const feedbackDraft = createValueStore<FeedbackComposeInput>(INITIAL)

export function updateFeedbackDraft(change: Partial<FeedbackComposeInput>): void {
  feedbackDraft.set({ ...feedbackDraft.get(), ...change })
}

/** Nur für Tests. */
export function _resetFeedbackDraftForTests(): void {
  feedbackDraft.set(INITIAL)
}
