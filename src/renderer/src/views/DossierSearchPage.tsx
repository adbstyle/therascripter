import { useCallback, useId, useMemo } from 'react'
import { ScopedSearchPage } from '../components/search/ScopedSearchPage'
import { useNavigation } from '../navigation/navigation'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { isSemanticUnavailable, useSearch } from '../hooks/useSearch'
import { useSpeakerNames } from '../hooks/useSpeakerNames'
import { dossierLabel, pluralize } from '../utils/dossierFormat'
import { useAmbiguousDossierNames } from '../stores/dossierNames'
import { SearchResultsList } from '../components/search/SearchResultsList'
import { ResultsHead } from '../components/search/ResultsHead'
import { isReordered } from '../stores/searchSession'
import { useViewMode } from '../viewMode/useViewMode'
import {
  documentRoute,
  resultOptions,
  resultSessionIds,
  type SearchOption
} from '../components/search/searchOptions'
import type { Dossier } from '../../../shared/types/Dossier'

interface DossierSearchPageProps {
  dossierId: string
}

/**
 * Suche in einem Patientendossier (#211, Prototyp «Suche mit Treffern»):
 * eine eigene Seite, aus dem Dossier über «Im Dossier suchen» erreicht. Sie
 * sucht nur in den Sitzungen und PDF-Dokumenten, die dem Dossier zum
 * Zeitpunkt der Suche zugeordnet sind (AK 1, Filter im Main-Prozess nach dem
 * Ranking: dieselbe Reihenfolge wie über alle Inhalte, AK 3). Der Kopf nennt
 * den Bereich bei jeder Suche (AK 2); umschalten lässt er sich nicht (OOS 2).
 * Keine Dossier-Treffer; Anfragen kommen nicht unter «Letzte Suchen» (OOS 3).
 * Anfrage und Treffer bleiben pro Dossier bis zur nächsten Suche, zum
 * Löschen des Dossiers oder zum Neustart (AK 4).
 */
export default function DossierSearchPage({
  dossierId
}: DossierSearchPageProps): React.JSX.Element {
  const { navigate } = useNavigation()
  const scope = useMemo(() => ({ kind: 'dossier' as const, dossierId }), [dossierId])
  const search = useSearch(scope)
  const { state } = search
  const ambiguous = useAmbiguousDossierNames()
  const dossier = useLiveQuery<Dossier | null>(
    () => window.api.dossiers.get(dossierId),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    null
  )
  const plain = useViewMode() === 'plain'
  const listId = `dossier-search-${useId().replace(/:/g, '')}`
  const options = useMemo(
    () => resultOptions(state.result, { includeDossiers: false }),
    [state.result]
  )
  const sessionIds = useMemo(() => resultSessionIds(state.result), [state.result])
  const speakerNames = useSpeakerNames(sessionIds, dossierId)
  const openOption = useCallback(
    (option: SearchOption) => {
      search.update({ activeKey: option.key, interacted: true })
      if (option.kind !== 'document' && option.kind !== 'hit') return
      const hit = option.kind === 'hit' ? option.hit : undefined
      navigate(documentRoute(option.doc, hit, dossierId), { anchorId: option.key })
    },
    [navigate, search, dossierId]
  )

  const name = dossier.data ? dossierLabel(dossier.data, ambiguous) : null
  const result = state.result
  const docCount = result?.results.length ?? 0
  const searched = state.submitted !== null && result !== null
  const semanticPending = state.semantic === 'pending'
  const noHits = searched && docCount === 0 && !semanticPending
  const announcement = !searched
    ? ''
    : noHits
      ? `Keine Treffer für «${state.submitted}»`
      : `${pluralize(docCount, 'Eintrag', 'Einträge')}${semanticPending ? ', Treffer nach Bedeutung werden gesucht' : ''}`

  return (
    <ScopedSearchPage
      search={search}
      options={options}
      listId={listId}
      onOpen={openOption}
      inputLabel={
        name ? `Suchanfrage im Patientendossier ${name}` : 'Suchanfrage im Patientendossier'
      }
      placeholder="Wonach suchen Sie? Ein Thema, ein Begriff oder ein Name"
      // Bereich bei jeder Suche erkennbar (AK 2)
      scopeLine={
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary">
          <span>Suche im Patientendossier</span>
          <button
            type="button"
            onClick={() => navigate({ kind: 'dossier', dossierId })}
            className="rounded-full bg-primary-light px-2 py-0.5 text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {name ?? '…'}
          </button>
          {/* Anzahl, sobald sie feststeht — auch «0 Dokumente» nach einer
              Suche ohne Treffer; vorher und während der Suche nach Bedeutung
              (noch keine Treffer) nur der Hinweis zu den Ausschnitten */}
          <span>
            {searched && (docCount > 0 || !semanticPending)
              ? `${pluralize(docCount, 'Eintrag', 'Einträge')} · Ausschnitte im Klartext`
              : 'Ausschnitte im Klartext'}
          </span>
        </p>
      }
      announcement={announcement}
      idle={
        <p className="text-sm leading-relaxed text-text-secondary">
          Die Suche findet Stellen nach ihrer Bedeutung, nach genauen Begriffen und nach den
          Klarnamen erwähnter Personen — nur in den Sitzungen, PDF-Dokumenten und Notizen dieses
          Patientendossiers.
        </p>
      }
    >
      {noHits && (
        <div className="rounded-lg border border-border px-4 py-5">
          <p className="text-sm font-semibold text-text-primary">
            Keine Treffer für «{state.submitted}»
          </p>
          <p className="mt-1 text-sm text-text-secondary">
            Im Patientendossier {name ?? ''} passt keine Stelle zu dieser Anfrage. Für alle Inhalte
            suchen Sie mit ⌘K.
            {isSemanticUnavailable(state.semantic) &&
              ' Die Suche nach Bedeutung hat dabei nicht mitgesucht.'}
          </p>
        </div>
      )}

      <SearchResultsList
        listId={listId}
        label={name ? `Treffer im Patientendossier ${name}` : 'Treffer im Patientendossier'}
        options={options}
        speakerNames={speakerNames}
        activeKey={state.activeKey}
        onSelect={openOption}
        showDocumentsHeading={false}
        semanticPending={semanticPending && searched}
        truncated={!!result?.truncated}
        selectable={plain}
        onUserScroll={() => {
          if (!state.interacted && searched) search.update({ interacted: true })
        }}
        scrollable={false}
        before={
          searched && docCount > 0 ? (
            <ResultsHead
              plain={plain}
              reordered={isReordered(state)}
              onSortByRelevance={search.sortByRelevance}
            />
          ) : null
        }
      />
    </ScopedSearchPage>
  )
}
