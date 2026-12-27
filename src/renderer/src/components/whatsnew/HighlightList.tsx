import {
  HIGHLIGHT_KIND_LABELS,
  type Highlight,
  type HighlightKind
} from '../../../../shared/release-highlights'

const KIND_DOTS: Record<HighlightKind, string> = {
  feature: 'bg-primary',
  improvement: 'bg-text-secondary',
  fix: 'bg-success'
}

export function HighlightList({ entries }: { entries: Highlight[] }): React.JSX.Element {
  return (
    <ul className="space-y-4">
      {entries.map((entry) => (
        <li key={entry.title}>
          <div className="flex flex-wrap items-baseline gap-x-2.5">
            <p className="text-sm font-semibold text-text-primary">{entry.title}</p>
            <span className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
              <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${KIND_DOTS[entry.kind]}`} />
              {HIGHLIGHT_KIND_LABELS[entry.kind]}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-text-secondary">{entry.text}</p>
        </li>
      ))}
    </ul>
  )
}
