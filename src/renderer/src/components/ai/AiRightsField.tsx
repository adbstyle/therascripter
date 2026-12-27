import type { DossierListItem } from '../../../../shared/types/Dossier'
import { AiRightsTable } from './AiRightsTable'
import type { AiRightsMap } from './aiRights'
import { AI_PAGE_TEXTS, AI_RIGHTS_TEXTS } from './aiTexts'

interface AiRightsFieldProps {
  /** null, solange die Liste lädt oder nicht geladen werden konnte. */
  dossiers: DossierListItem[] | null
  failed: boolean
  onReload: () => void
  rights: AiRightsMap
  onChange: (change: (rights: AiRightsMap) => AiRightsMap) => void
  texts: { loadFailed: string; empty: string }
  tableLabel?: string
}

/** Die Tabelle der Rechte samt Laden, Fehler und leerer Liste. */
export function AiRightsField({
  dossiers,
  failed,
  onReload,
  rights,
  onChange,
  texts,
  tableLabel
}: AiRightsFieldProps): React.JSX.Element {
  if (dossiers === null) {
    if (!failed) return <p className="text-sm text-text-tertiary">{AI_RIGHTS_TEXTS.loading}</p>
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-error-text">
          {texts.loadFailed}
        </p>
        <button
          type="button"
          className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          onClick={onReload}
        >
          {AI_PAGE_TEXTS.retry}
        </button>
      </div>
    )
  }
  if (dossiers.length === 0) return <p className="text-sm text-text-secondary">{texts.empty}</p>
  return (
    <AiRightsTable dossiers={dossiers} rights={rights} onChange={onChange} label={tableLabel} />
  )
}
