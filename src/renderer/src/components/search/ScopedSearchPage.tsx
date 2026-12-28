import { useEffect, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { RotateCw, Search } from 'lucide-react'
import { PageBar } from '../shell/PageBar'
import { PageBody } from '../shell/PageContainer'
import type { UseSearchResult } from '../../hooks/useSearch'
import { semanticNotice } from '../../utils/searchNotice'
import { SemanticNoticeBox } from './SemanticNoticeBox'
import type { SearchScope } from '../../../../shared/types/Search'
import { moveActive, optionId, type SearchOption } from './searchOptions'

interface ScopedSearchPageProps {
  /** Überschrift in der Seitenzeile. */
  title: string
  search: UseSearchResult
  /** Auswählbare Einträge in Anzeigereihenfolge. */
  options: SearchOption[]
  listId: string
  /** Scope of the search; decides the wording of the notices. */
  scope?: SearchScope['kind']
  onOpen: (option: SearchOption) => void
  /** Accessible name of the input. */
  inputLabel: string
  placeholder: string
  /** Above the input. */
  header?: ReactNode
  /** Line below the input that names the scope. */
  scopeLine?: ReactNode
  /** Text of the live region; left out when the page shows its own status line. */
  announcement?: string
  /** Ids of all lists the input controls, if there is more than one. */
  controls?: string
  /** Shown before the first search. */
  idle: ReactNode
  /** false as long as parts of the results are still missing (scroll restoration). */
  ready?: boolean
  /** Results. */
  children: ReactNode
}

/**
 * Frame of a search with its own page (#211, #282): input with keyboard,
 * two-stage notices, idle and error state, return to the same place.
 */
export function ScopedSearchPage({
  title,
  search,
  options,
  listId,
  scope,
  onOpen,
  inputLabel,
  placeholder,
  header,
  scopeLine,
  announcement,
  controls,
  idle,
  ready = true,
  children
}: ScopedSearchPageProps): React.JSX.Element {
  const { state } = search
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Ohne gemerkte Anfrage gleich ins Feld; beim Zurückkehren bleibt die Stelle
    if (state.submitted === null) inputRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeIndex =
    state.activeKey === null ? -1 : options.findIndex((o) => o.key === state.activeKey)

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      search.update({
        activeKey: moveActive(options, state.activeKey, event.key === 'ArrowDown' ? 1 : -1),
        interacted: true
      })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const active = activeIndex >= 0 ? options[activeIndex] : null
      if (active) onOpen(active)
      else search.searchNow()
    } else if (event.key === 'Escape' && state.activeKey !== null) {
      event.preventDefault()
      search.update({ activeKey: null })
    }
  }

  const searched = state.submitted !== null && state.result !== null
  const notice = semanticNotice(search.availability, state.semantic, scope)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBar title={title} />
      <PageBody restoreWhen={ready}>
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-6 pb-6 pt-5">
          {header}
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2.5 rounded-lg border border-border-strong bg-surface-0 px-3 py-2 focus-within:ring-2 focus-within:ring-primary">
              <Search
                className="h-5 w-5 shrink-0 text-text-tertiary"
                strokeWidth={1.75}
                aria-hidden
              />
              <span className="sr-only">{inputLabel}</span>
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                aria-expanded={options.length > 0}
                aria-controls={controls ?? listId}
                aria-autocomplete="list"
                aria-activedescendant={activeIndex >= 0 ? optionId(listId, activeIndex) : undefined}
                value={state.query}
                maxLength={200}
                onChange={(e) => search.setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={placeholder}
                className="min-w-0 flex-1 bg-transparent text-sm text-text-primary outline-none placeholder:text-text-tertiary"
              />
            </label>
            {scopeLine}
          </div>

          {notice && (
            <SemanticNoticeBox
              notice={notice}
              onRetryModel={() => void search.retryModel()}
              onRetrySemantic={search.retrySemantic}
              canRetrySemantic={state.submitted !== null}
            />
          )}

          {announcement !== undefined && (
            <div role="status" aria-live="polite" className="sr-only">
              {announcement}
            </div>
          )}

          {!searched && !state.failed && idle}

          {state.failed && state.submitted !== null && (
            <div role="alert" className="rounded-lg border border-border px-4 py-5">
              <p className="text-sm font-semibold text-text-primary">
                Die Suche ist fehlgeschlagen.
              </p>
              <p className="mt-1 text-sm text-text-secondary">
                Die Anfrage «{state.submitted}» liess sich gerade nicht ausführen.
              </p>
              <button
                type="button"
                onClick={() => search.searchNow(state.submitted ?? state.query)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-0 px-2.5 py-1 text-xs text-text-primary hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Erneut versuchen
              </button>
            </div>
          )}

          {children}
        </div>
      </PageBody>
    </div>
  )
}
