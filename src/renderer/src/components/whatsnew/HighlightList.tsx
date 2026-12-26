import { HIGHLIGHT_KIND_LABELS, type Highlight } from '../../../../shared/release-highlights'

export function HighlightList({ entries }: { entries: Highlight[] }): React.JSX.Element {
  return (
    <ul className="space-y-4">
      {entries.map((entry) => (
        <li key={entry.title}>
          <span className="inline-block rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary-hover">
            {HIGHLIGHT_KIND_LABELS[entry.kind]}
          </span>
          <p className="mt-1 text-sm font-semibold text-text-primary">{entry.title}</p>
          <p className="text-sm text-text-secondary">{entry.text}</p>
        </li>
      ))}
    </ul>
  )
}
