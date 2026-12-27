/** Überschrift und Auszug einer Notiz ohne eigenen Titel (#265). */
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

/** Auszug einer Notiz mit eigenem Titel: der Text von Anfang an. */
export function noteExcerpt(text: string): string {
  return text.trim().slice(0, NOTE_EXCERPT_CHARS)
}
