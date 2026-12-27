import { memo } from 'react'
import { unitNameDative } from '../../utils/literatureFormat'
import {
  paragraphBlockText,
  type BlockHighlight,
  type ReaderBlock
} from '../../utils/literatureBlocks'
import type { LiteratureFormat } from '../../../../shared/types/Literature'

type ParagraphBlock = Extract<ReaderBlock, { kind: 'paragraph' }>

function marked(text: string, marks: BlockHighlight['marks']): React.ReactNode {
  if (marks.length === 0) return text
  const parts: React.ReactNode[] = []
  let at = 0
  for (const mark of marks) {
    if (mark.start < at) continue
    parts.push(text.slice(at, mark.start))
    parts.push(
      <mark key={mark.start} className="search-hit-term bg-transparent text-inherit">
        {text.slice(mark.start, mark.end)}
      </mark>
    )
    at = mark.end
  }
  parts.push(text.slice(at))
  return parts
}

const Paragraph = memo(function Paragraph({
  block,
  index,
  highlight
}: {
  block: ParagraphBlock
  index: number
  highlight: BlockHighlight | null
}): React.JSX.Element {
  return (
    <p
      data-block={index}
      data-search-hit={highlight ? 'true' : undefined}
      className={`mb-3 break-words ${highlight?.bar ? 'search-hit-paragraph-semantic' : ''}`}
    >
      {marked(paragraphBlockText(block), highlight?.marks ?? [])}
    </p>
  )
})

/**
 * Der Text eines Werks (#278 AK 3): Absätze und Hinweise auf fehlenden Text.
 * Der ganze Text steht im DOM, so stimmt die gemerkte Lesestelle. Text aus der
 * Datei wird nur als React-Text gezeigt.
 */
export const ReaderText = memo(function ReaderText({
  blocks,
  format,
  highlights
}: {
  blocks: ReaderBlock[]
  format: LiteratureFormat
  /** Search hit, by block index. */
  highlights?: ReadonlyMap<number, BlockHighlight> | null
}): React.JSX.Element {
  return (
    <div className="reader-text text-base leading-relaxed text-text-primary">
      {blocks.map((block, index) =>
        block.kind === 'paragraph' ? (
          <Paragraph
            key={block.key}
            block={block}
            index={index}
            highlight={highlights?.get(index) ?? null}
          />
        ) : (
          // Nicht auswählbar: der Hinweis soll in keiner Kopie stehen
          <p
            key={block.key}
            data-block={index}
            role="note"
            className="my-4 select-none rounded-lg border border-dashed border-border-strong px-3 py-2 text-sm text-text-secondary"
          >
            An dieser Stelle fehlt der Text von {block.count.toLocaleString('de-CH')}{' '}
            {unitNameDative(format, block.count)}.
          </p>
        )
      )}
    </div>
  )
})
