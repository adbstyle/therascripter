/** Feedback-Adresse, Längengrenze und Arten der Nachricht (Einstellungen → Feedback). */
export const FEEDBACK_EMAIL = 'therascript.flatworm325@passmail.com'

export const FEEDBACK_MAX_LENGTH = 1500

export const FEEDBACK_KINDS = [
  { id: 'problem', label: 'Problem', placeholder: 'Was wollten Sie tun, und was ist passiert?' },
  { id: 'idea', label: 'Idee', placeholder: 'Was würde Ihnen die Arbeit erleichtern?' },
  { id: 'question', label: 'Frage', placeholder: 'Was möchten Sie wissen?' }
] as const

export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]['id']
