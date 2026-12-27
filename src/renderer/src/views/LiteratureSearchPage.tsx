import { useCallback, useId, useMemo } from 'react'
import { Loader2 } from 'lucide-react'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { isSemanticUnavailable, useSearch } from '../hooks/useSearch'
import { useNavigation } from '../navigation/navigation'
import {
  EMPTY_SEARCH_ENTRY,
  isReordered,
  searchEntryKey,
  updateSearchEntry
} from '../stores/searchSession'
import { LiteratureCoverageNotice } from '../components/search/LiteratureCoverageNotice'
import { LiteratureResults } from '../components/search/LiteratureResults'
import { ResultsHead } from '../components/search/ResultsHead'
import { ScopedSearchPage } from '../components/search/ScopedSearchPage'
import {
  literatureOptions,
  literatureRoute,
  type SearchOption
} from '../components/search/searchOptions'
import { literatureStatusLine } from '../utils/literatureSearchStatus'
import type { LiteratureListItem } from '../../../shared/types/Literature'

interface LiteratureSearchPageProps {
  /** Search inside this work; without it the whole library. */
  workId?: string
  /** The library search was reached from this work. */
  fromWorkId?: string
}

/**
 * Suche in der Fachliteratur (#282): über die Bibliothek oder in einem Werk,
 * mit Wechsel dazwischen, wenn man von einem Werk kommt. Anfrage und Treffer
 * bleiben, so führt ‹ aus dem Lesen an dieselbe Stelle zurück (AK 7).
 */
export default function LiteratureSearchPage({
  workId,
  fromWorkId
}: LiteratureSearchPageProps): React.JSX.Element {
  const { navigate } = useNavigation()
  const scope = useMemo(
    () => (workId ? { kind: 'work' as const, workId } : { kind: 'library' as const }),
    [workId]
  )
  const search = useSearch(scope)
  const { state } = search
  const originId = workId ?? fromWorkId
  const origin = useLiveQuery<LiteratureListItem | null>(
    () => (originId ? window.api.literature.get(originId) : Promise.resolve(null)),
    [(cb) => window.api.literature.onChanged(() => cb())],
    null
  )
  const listId = `literature-search-${useId().replace(/:/g, '')}`
  const single = workId !== undefined

  const literature = state.result?.literature ?? null
  const works = useMemo(() => literature?.works ?? [], [literature])
  const options = useMemo(() => literatureOptions(works, { heads: !single }), [works, single])

  const openOption = useCallback(
    (option: SearchOption) => {
      search.update({ activeKey: option.key, interacted: true })
      if (option.kind !== 'work' && option.kind !== 'passage') return
      navigate(literatureRoute(option), { anchorId: option.key })
    },
    [navigate, search]
  )

  /** Switching takes the query along and replaces the history entry. */
  function switchScope(toWork: boolean): void {
    if (!originId || toWork === single) return
    const target = toWork
      ? { kind: 'work' as const, workId: originId }
      : { kind: 'library' as const }
    updateSearchEntry(searchEntryKey(target), { ...EMPTY_SEARCH_ENTRY, query: state.query })
    navigate(
      toWork
        ? { kind: 'literatureSearch', workId: originId }
        : { kind: 'literatureSearch', fromWorkId: originId },
      { replace: true }
    )
  }

  const searched = state.submitted !== null && literature !== null
  const semanticPending = state.semantic === 'pending'
  const statusLine = searched
    ? literatureStatusLine(literature, { semanticPending, singleWork: single })
    : ''
  const nothing = searched && !semanticPending && works.length === 0

  return (
    <ScopedSearchPage
      search={search}
      options={options}
      listId={listId}
      scope={scope.kind}
      onOpen={openOption}
      inputLabel={single ? 'Thema oder Begriff' : 'Thema, Begriff, Titel oder Autor'}
      placeholder={single ? 'Thema oder Begriff' : 'Thema, Begriff, Titel oder Autor'}
      header={
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold leading-7 text-text-primary">
              {single ? 'Im Werk suchen' : 'Bibliothek durchsuchen'}
            </h1>
            {workId && origin.data && (
              <button
                type="button"
                onClick={() => navigate({ kind: 'literatureWork', workId })}
                className="max-w-full break-words text-left text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {origin.data.title}
              </button>
            )}
          </div>
          {originId && origin.data && (
            <ScopeSwitch single={single} name={`${listId}-scope`} onChange={switchScope} />
          )}
        </div>
      }
      idle={
        <p className="text-sm leading-relaxed text-text-secondary">
          Suchen Sie nach einem Thema oder genauen Begriffen. Deutsche Anfragen finden auch passende
          Stellen in englischen Texten.
        </p>
      }
    >
      {searched && (
        <LiteratureCoverageNotice
          coverage={literature.coverage}
          singleWork={single}
          onRetry={() => search.searchNow(state.submitted ?? state.query)}
        />
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p role="status" aria-live="polite" className="text-sm text-text-secondary">
          {statusLine}
        </p>
        {nothing && single && originId && (
          <button
            type="button"
            onClick={() => switchScope(false)}
            className="rounded-md border border-border-strong bg-surface-0 px-2.5 py-1 text-xs text-text-primary hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            In der ganzen Bibliothek suchen
          </button>
        )}
      </div>
      {nothing && isSemanticUnavailable(state.semantic) && (
        <p className="text-sm text-text-secondary">
          Die Suche nach Bedeutung hat dabei nicht mitgesucht.
        </p>
      )}
      {searched && isReordered(state) && (
        <ResultsHead plain reordered onSortByRelevance={search.sortByRelevance} />
      )}

      <div
        onWheel={() => {
          if (!state.interacted && searched) search.update({ interacted: true })
        }}
        onTouchMove={() => {
          if (!state.interacted && searched) search.update({ interacted: true })
        }}
      >
        <LiteratureResults
          id={listId}
          optionListId={listId}
          label="Treffer in der Fachliteratur"
          works={works}
          heads={!single}
          activeKey={state.activeKey}
          onSelect={openOption}
        />
      </div>

      {semanticPending && searched && (
        <p className="flex items-center gap-2 text-xs text-text-secondary">
          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} aria-hidden />
          Treffer nach Bedeutung werden gesucht …
        </p>
      )}
      {literature?.truncated && (
        <p className="text-xs text-text-secondary">
          Es gibt weitere Treffer. Angezeigt werden die passendsten — verfeinern Sie die Anfrage, um
          die übrigen zu finden.
        </p>
      )}
    </ScopedSearchPage>
  )
}

function ScopeSwitch({
  single,
  name,
  onChange
}: {
  single: boolean
  name: string
  onChange: (toWork: boolean) => void
}): React.JSX.Element {
  const option = (toWork: boolean, label: string): React.JSX.Element => (
    <label className="cursor-pointer">
      <input
        type="radio"
        name={name}
        checked={single === toWork}
        onChange={() => onChange(toWork)}
        className="peer sr-only"
      />
      <span className="block rounded-md px-2.5 py-1 text-xs text-text-secondary peer-checked:bg-surface-0 peer-checked:text-text-primary peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
        {label}
      </span>
    </label>
  )
  return (
    <div
      role="radiogroup"
      aria-label="Bereich der Suche"
      className="flex shrink-0 gap-0.5 rounded-lg bg-surface-2 p-0.5"
    >
      {option(true, 'Dieses Werk')}
      {option(false, 'Ganze Bibliothek')}
    </div>
  )
}
