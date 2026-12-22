import type { ViewMode } from '../../../shared/types/ViewMode'
import { tiptapParagraphToText } from '../../../shared/utils/tiptapToText'

const QUOTES_PER_SPEAKER = 2
const MAX_QUOTE_LENGTH = 140

export interface SpeakerExcerpt {
  key: string
  /** Gespeichertes Label («Person A»), nie der zugeordnete Name. */
  label: string
  quotes: string[]
}

interface JsonNode {
  type?: unknown
  attrs?: Record<string, unknown> | null
  content?: unknown
}

function childrenOf(node: unknown): JsonNode[] {
  const content = (node as JsonNode | null)?.content
  return Array.isArray(content) ? content : []
}

function shorten(text: string): string {
  return text.length > MAX_QUOTE_LENGTH ? `${text.slice(0, MAX_QUOTE_LENGTH - 1).trimEnd()}…` : text
}

/**
 * Die Sprecher eines Transkripts in der Reihenfolge ihres ersten Auftretens, je
 * mit ihren zwei längsten Absätzen als gekürztem Zitat in der gewählten Ansicht.
 * Hat der User Absätze zusammengefügt, zählt der Text ab jedem Sprecher für
 * diesen; Text vor dem ersten Sprecher eines Absatzes gehört niemandem.
 */
export function speakerExcerpts(doc: unknown, viewMode: ViewMode): SpeakerExcerpt[] {
  const texts = new Map<string, { label: string; paragraphs: string[] }>()

  for (const paragraph of childrenOf(doc)) {
    const nodes = childrenOf(paragraph)
    const starts = nodes.flatMap((node, i) => (node.type === 'speakerLabel' ? [i] : []))
    starts.forEach((start, i) => {
      const key = nodes[start].attrs?.speaker
      if (typeof key !== 'string' || key === '') return
      const text = tiptapParagraphToText(
        { content: nodes.slice(start, starts[i + 1]) },
        {
          includeSpeakers: false,
          includeTimestamps: false,
          compact: true,
          chips: viewMode === 'plain' ? 'original' : 'token'
        }
      )
      const entry = texts.get(key) ?? {
        label: String(nodes[start].attrs?.label ?? `Person ${key}`),
        paragraphs: []
      }
      if (text) entry.paragraphs.push(text)
      texts.set(key, entry)
    })
  }

  return [...texts].map(([key, { label, paragraphs }]) => ({
    key,
    label,
    quotes: paragraphs
      .sort((a, b) => b.length - a.length)
      .slice(0, QUOTES_PER_SPEAKER)
      .map(shorten)
  }))
}
