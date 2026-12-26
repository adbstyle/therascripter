/** Überschrift und Auszug einer Notiz: Notizen haben keinen eigenen Titel (#265). */
export const NOTE_HEADING_CHARS = 120
export const NOTE_EXCERPT_CHARS = 300

export function noteHeadingAndExcerpt(text: string): { heading: string; excerpt: string } {
  const trimmed = text.trim()
  const end = trimmed.indexOf('\n')
  const first = (end < 0 ? trimmed : trimmed.slice(0, end)).trim()
  return {
    heading: first.slice(0, NOTE_HEADING_CHARS) || 'Leere Notiz',
    excerpt:
      end < 0
        ? ''
        : trimmed
            .slice(end + 1)
            .trim()
            .slice(0, NOTE_EXCERPT_CHARS)
  }
}
