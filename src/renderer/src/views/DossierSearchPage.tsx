import { useCallback, useId, useMemo } from 'react'
import { LiteratureCoverageNotice } from '../components/search/LiteratureCoverageNotice'
import { LiteratureResults } from '../components/search/LiteratureResults'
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
import { literatureStatusLine } from '../utils/literatureSearchStatus'
import {
  documentRoute,
  literatureOptions,
  literatureRoute,
  resultOptions,
  resultSessionIds,
  type SearchOption
} from '../components/search/searchOptions'
import type { Dossier } from '../../../shared/types/Dossier'
import type { DossierLiteratureItem } from '../../../shared/types/Literature'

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
 *
 * Unter den Treffern stehen die Textstellen der verknüpften Fachliteratur
 * (#283). Gezeigt werden nur Werke, die jetzt verknüpft sind — auch in
 * gemerkten Treffern.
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
  const linked = useLiveQuery<DossierLiteratureItem[]>(
    () => window.api.literature.listForDossier(dossierId),
    [
      (cb) => window.api.literature.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    []
  )
  const literature = state.result?.literature ?? null
  const showLiterature =
    literature !== null && literature.coverage.total > 0 && linked.data.length > 0
  const works = useMemo(() => {
    const ids = new Set(linked.data.map((work) => work.id))
    return literature?.works.filter((work) => ids.has(work.id)) ?? []
  }, [literature, linked.data])
  const entryOptions = useMemo(
    () => resultOptions(state.result, { includeDossiers: false }),
    [state.result]
  )
  const options = useMemo(
    () => [...entryOptions, ...(showLiterature ? literatureOptions(works, { heads: true }) : [])],
    [entryOptions, showLiterature, works]
  )
  const sessionIds = useMemo(() => resultSessionIds(state.result), [state.result])
  const speakerNames = useSpeakerNames(sessionIds, dossierId)
  const openOption = useCallback(
    (option: SearchOption) => {
      search.update({ activeKey: option.key, interacted: true })
      if (option.kind === 'work' || option.kind === 'passage') {
        navigate(literatureRoute(option), { anchorId: option.key })
        return
      }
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
  const entryAnnouncement = !searched
    ? ''
    : noHits
      ? `Keine Treffer für «${state.submitted}»`
      : `${pluralize(docCount, 'Eintrag', 'Einträge')}${semanticPending ? ', Treffer nach Bedeutung werden gesucht' : ''}`
  const literatureLine =
    searched && showLiterature && works.length > 0
      ? literatureStatusLine({ ...literature, works }, { semanticPending, singleWork: false })
      : ''
  const announcement = literatureLine
    ? `${entryAnnouncement}. Fachliteratur: ${literatureLine}`
    : entryAnnouncement
  const literatureListId = `${listId}-literature`
  const reordered = isReordered(state)
  const markInteracted = (): void => {
    if (!state.interacted && searched) search.update({ interacted: true })
  }

  return (
    <ScopedSearchPage
      title="Im Dossier suchen"
      search={search}
      options={options}
      listId={listId}
      scope="dossier"
      controls={showLiterature ? `${listId} ${literatureListId}` : listId}
      // The literature section appears once the links are known
      ready={literature === null || !linked.loading}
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
          Patientendossiers{linked.data.length > 0 && ' und in der verknüpften Fachliteratur'}.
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
        options={entryOptions}
        speakerNames={speakerNames}
        activeKey={state.activeKey}
        onSelect={openOption}
        showDocumentsHeading={false}
        semanticPending={semanticPending && searched}
        truncated={!!result?.truncated}
        selectable={plain}
        onUserScroll={markInteracted}
        scrollable={false}
        before={
          searched && (docCount > 0 || reordered) ? (
            <ResultsHead
              plain={plain || docCount === 0}
              reordered={reordered}
              onSortByRelevance={search.sortByRelevance}
            />
          ) : null
        }
      />

      {searched && showLiterature && (
        <section
          aria-labelledby={`${literatureListId}-heading`}
          className="mt-2 flex flex-col gap-2"
          onWheel={markInteracted}
          onTouchMove={markInteracted}
        >
          <h2
            id={`${literatureListId}-heading`}
            className="text-sm font-semibold text-text-primary"
          >
            Fachliteratur
          </h2>
          <LiteratureCoverageNotice
            coverage={literature.coverage}
            singleWork={false}
            onRetry={() => search.searchNow(state.submitted ?? state.query)}
          />
          {works.length === 0 && !semanticPending && (
            <p className="text-sm text-text-secondary">
              {literature.coverage.pending > 0 ? 'Bisher keine' : 'Keine'} Textstelle in der
              verknüpften Fachliteratur.
            </p>
          )}
          <LiteratureResults
            id={literatureListId}
            optionListId={listId}
            indexOffset={entryOptions.length}
            labelledBy={`${literatureListId}-heading`}
            works={works}
            heads
            activeKey={state.activeKey}
            onSelect={openOption}
          />
          {literature.truncated && (
            <p className="text-xs text-text-secondary">
              Es gibt weitere Treffer. Angezeigt werden die passendsten — verfeinern Sie die
              Anfrage, um die übrigen zu finden.
            </p>
          )}
        </section>
      )}
    </ScopedSearchPage>
  )
}
