import { memo } from 'react'
import { unitNameDative } from '../../utils/literatureFormat'
import { paragraphBlockText, type ReaderBlock } from '../../utils/literatureBlocks'
import type { LiteratureFormat } from '../../../../shared/types/Literature'

type ParagraphBlock = Extract<ReaderBlock, { kind: 'paragraph' }>

const Paragraph = memo(function Paragraph({
  block,
  index
}: {
  block: ParagraphBlock
  index: number
}): React.JSX.Element {
  return (
    <p data-block={index} className="mb-3 break-words">
      {paragraphBlockText(block)}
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
  format
}: {
  blocks: ReaderBlock[]
  format: LiteratureFormat
}): React.JSX.Element {
  return (
    <div className="reader-text text-base leading-relaxed text-text-primary">
      {blocks.map((block, index) =>
        block.kind === 'paragraph' ? (
          <Paragraph key={block.key} block={block} index={index} />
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
