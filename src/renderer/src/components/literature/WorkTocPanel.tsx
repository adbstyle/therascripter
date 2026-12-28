import type { LiteratureTocEntry } from '../../../../shared/types/Literature'

/** Einzug je Ebene; tiefere Ebenen stehen wie die vierte. */
const INDENT = ['pl-2', 'pl-6', 'pl-10', 'pl-14']

/** Tab «Inhalt» der Leseseite: das Inhaltsverzeichnis des Werks (#286 AK 3, #303). */
export function WorkTocPanel({
  toc,
  onSelect
}: {
  toc: LiteratureTocEntry[]
  onSelect: (entry: LiteratureTocEntry) => void
}): React.JSX.Element {
  return (
    <nav aria-label="Inhaltsverzeichnis" className="px-2 py-2">
      <ul>
        {toc.map((entry, index) => (
          <li key={index}>
            <button
              type="button"
              onClick={() => onSelect(entry)}
              className={`w-full break-words rounded-md py-1.5 pr-2 text-left text-sm text-text-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${INDENT[Math.min(entry.level, INDENT.length) - 1]}`}
            >
              {entry.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
