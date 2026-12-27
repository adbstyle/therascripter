import { ScanText } from 'lucide-react'
import type { LiteratureListItem } from '../../../../shared/types/Literature'

/** «Texterkennung neu starten» (#285 AK 5), nur für PDF. */
export function RestartOcrButton({
  work,
  className,
  onClick
}: {
  work: LiteratureListItem
  className: string
  onClick: () => void
}): React.JSX.Element | null {
  if (work.format !== 'pdf') return null
  // Solange verarbeitet wird, bleibt der Knopf fokussierbar, tut aber nichts
  const busy = work.processing.state === 'waiting' || work.processing.state === 'running'
  return (
    <button
      type="button"
      onClick={busy ? undefined : onClick}
      aria-disabled={busy || undefined}
      className={`${className} aria-disabled:opacity-60`}
    >
      <ScanText className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      Texterkennung neu starten
    </button>
  )
}
