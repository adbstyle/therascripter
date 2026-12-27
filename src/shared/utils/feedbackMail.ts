import { FEEDBACK_EMAIL, FEEDBACK_KINDS } from '../constants/feedback'
import type { FeedbackComposeInput } from '../validation/feedback-schemas'

export interface TechnicalInfo {
  /** App-Version; fehlt, wo sie schon daneben steht (Über-Seite). */
  version?: string
  /** macOS-Version, z. B. «26.2» (Fallback «Darwin 25.0.0»). */
  osVersion: string
  chip: string
  totalMemoryGB: number
}

/** «TheraScript 0.13.0 · macOS 26.2 · Apple M3 · 16 GB RAM» */
export function technicalInfoLine(info: TechnicalInfo): string {
  return [
    info.version ? `TheraScript ${info.version}` : null,
    info.osVersion.startsWith('Darwin') ? info.osVersion : `macOS ${info.osVersion}`,
    info.chip,
    `${info.totalMemoryGB} GB RAM`
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * `mailto:`-URL der Feedback-Nachricht. `encodeURIComponent`, weil
 * `URLSearchParams` Leerzeichen als `+` schriebe, das Mail-Programme stehen
 * lassen; Zeilenumbrüche als CRLF (RFC 6068). Wirft bei halben
 * Ersatzzeichen (zerschnittenes Emoji).
 */
export function buildFeedbackMailto(input: FeedbackComposeInput, technical: TechnicalInfo): string {
  const label = FEEDBACK_KINDS.find((k) => k.id === input.kind)!.label
  const body = input.includeTechnicalInfo
    ? `${input.text}\n\nTechnische Angaben:\n${technicalInfoLine(technical)}`
    : input.text
  const subject = encodeURIComponent(`TheraScript Feedback: ${label}`)
  const encodedBody = encodeURIComponent(body.replace(/\r\n|\r|\n/g, '\r\n'))
  return `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${encodedBody}`
}
