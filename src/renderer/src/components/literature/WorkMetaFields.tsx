import type { Ref } from 'react'
import type { WorkMetaAutosave } from '../../hooks/useWorkMetaAutosave'
import { unitName } from '../../utils/literatureFormat'
import { FULL_TIMESTAMP_FORMAT } from '../../utils/sessionDates'
import { MAX_LITERATURE_META_CHARS } from '../../../../shared/literature-config'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

const INPUT =
  'w-full rounded-lg border border-border-strong bg-surface-0 px-2.5 py-1.5 text-sm font-normal text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary aria-invalid:border-error-border'
const LABEL = 'flex flex-col gap-1 text-xs font-semibold text-text-secondary'

const READABILITY = {
  full: 'Vollständig lesbar',
  partial: 'Teilweise lesbar',
  none: 'Nicht lesbar'
} as const

/** Tab «Angaben» der Leseseite (#278 AK 2): Autor und Jahr, darunter Eckdaten. */
export function WorkMetaFields({
  item,
  meta,
  authorRef
}: {
  item: LiteratureListItem
  /** Gehört der Seite: sie zeigt einen Fehler auch bei ausgeblendeter Leiste. */
  meta: WorkMetaAutosave
  authorRef?: Ref<HTMLInputElement>
}): React.JSX.Element {
  const details: [string, string][] = [
    ['Format', item.format.toUpperCase()],
    ['Hinzugefügt', FULL_TIMESTAMP_FORMAT.format(new Date(item.createdAt))]
  ]
  if (item.textGen > 0) {
    details.push(
      ['Wörter', item.wordCount.toLocaleString('de-CH')],
      [unitName(item.format, item.partCount), item.partCount.toLocaleString('de-CH')]
    )
  }
  if (item.readability) details.push(['Lesbarkeit', READABILITY[item.readability]])

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <label className={LABEL}>
        Autor
        <input
          ref={authorRef}
          type="text"
          value={meta.values.author}
          maxLength={MAX_LITERATURE_META_CHARS}
          onChange={(e) => meta.change('author', e.target.value)}
          onBlur={() => meta.blur('author')}
          className={INPUT}
        />
      </label>
      <div className="flex flex-col gap-1">
        <label className={LABEL}>
          Jahr
          <input
            type="text"
            inputMode="numeric"
            value={meta.values.year}
            onChange={(e) => meta.change('year', e.target.value)}
            onBlur={() => meta.blur('year')}
            aria-invalid={meta.yearError !== null || undefined}
            aria-describedby={meta.yearError ? 'work-year-error' : undefined}
            className={INPUT}
          />
        </label>
        {meta.yearError && (
          <p id="work-year-error" className="text-xs text-error-text">
            {meta.yearError}
          </p>
        )}
      </div>
      {meta.failed && (
        <p role="alert" className="text-xs text-error-text">
          Die Angaben sind noch nicht gespeichert.
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        {details.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-text-secondary">{term}</dt>
            <dd className="text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
      {item.format === 'epub' && (
        <p className="text-xs text-text-secondary">
          Wenn Sie das E-Book in der App Bücher öffnen, legt diese eine eigene Kopie an, je nach
          Einstellung auch in iCloud. TheraScript kann diese Kopie nicht entfernen.
        </p>
      )}
    </div>
  )
}
