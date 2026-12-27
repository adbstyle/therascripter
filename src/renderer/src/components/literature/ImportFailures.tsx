import { X } from 'lucide-react'
import { setImportFailures, useImportFailures } from '../../stores/literatureImport'
import { literatureFailedTitle } from '../../utils/literatureImportNotice'
import { tooltip } from '../tooltip/tooltip'

/** Abgelehnte Dateien mit ihrem Grund (#278 AK 8); ein Toast fasste die Liste nicht. */
export function ImportFailures(): React.JSX.Element | null {
  const failures = useImportFailures()
  if (failures.length === 0) return null

  return (
    <div role="alert" className="rounded-lg border border-border-strong bg-surface-1 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-error-text">
          {literatureFailedTitle(failures.length)}
        </p>
        <button
          type="button"
          onClick={() => setImportFailures([])}
          aria-label="Hinweis schliessen"
          {...tooltip('Hinweis schliessen')}
          className="-mr-1.5 -mt-1 rounded p-1 text-text-tertiary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <X className="h-4 w-4" strokeWidth={2} aria-hidden />
        </button>
      </div>
      <ul className="mt-1.5 flex max-h-[40vh] flex-col gap-1 overflow-y-auto">
        {failures.map((failure, index) => (
          <li key={index} className="break-words text-xs text-text-secondary">
            <span className="text-text-primary">{failure.fileName}</span> — {failure.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}
