import type { SearchNoteFocus } from '../../../shared/types/Search'

export interface NoteMark {
  start: number
  end: number
}

/** Wo die Fundstelle im aktuellen Text steht; null, wenn es sie nicht mehr gibt. */
export function resolveNoteFocus(text: string, focus: SearchNoteFocus): NoteMark | null {
  if (!focus.anchor) return null
  const length = focus.end - focus.start
  const start = text.startsWith(focus.anchor, focus.start)
    ? focus.start
    : text.indexOf(focus.anchor)
  if (start < 0) return null
  return { start, end: Math.min(text.length, start + length) }
}
