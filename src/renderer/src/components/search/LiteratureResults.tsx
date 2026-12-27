import { useEffect } from 'react'
import type { MouseEvent } from 'react'
import { BookOpen } from 'lucide-react'
import type { LiteratureWorkResult } from '../../../../shared/types/Search'
import { bylineOf } from '../../utils/literatureFormat'
import { SnippetText } from './SearchResultsList'
import { literatureOptions, optionId, type LiteratureOption } from './searchOptions'

interface LiteratureResultsProps {
  /** Id of this listbox. */
  id: string
  /** Prefix and first index of the option ids, shared with the input. */
  optionListId: string
  indexOffset?: number
  label?: string
  labelledBy?: string
  works: LiteratureWorkResult[]
  /** false in the search inside one work: passages only. */
  heads: boolean
  activeKey: string | null
  onSelect: (option: LiteratureOption) => void
}

/**
 * Hits in the Fachliteratur (#282, #283): per work a head row and its passages.
 * The text of a work is no patient data, so snippets are selectable in both
 * views.
 */
export function LiteratureResults({
  id,
  optionListId,
  indexOffset = 0,
  label,
  labelledBy,
  works,
  heads,
  activeKey,
  onSelect
}: LiteratureResultsProps): React.JSX.Element {
  const options = literatureOptions(works, { heads })
  const indexOf = new Map(options.map((option, i) => [option.key, indexOffset + i]))
  const activeIndex = activeKey === null ? undefined : indexOf.get(activeKey)

  // Keep the option chosen with the arrow keys visible
  useEffect(() => {
    if (activeIndex === undefined) return
    const element = document.getElementById(optionId(optionListId, activeIndex))
    element?.scrollIntoView?.({ block: 'nearest' })
  }, [activeIndex, optionListId])

  const row = (option: LiteratureOption): React.JSX.Element => (
    <Row
      key={option.key}
      id={optionId(optionListId, indexOf.get(option.key) as number)}
      option={option}
      active={option.key === activeKey}
      onSelect={onSelect}
    />
  )

  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      aria-labelledby={labelledBy}
      className="flex flex-col gap-1.5"
    >
      {heads
        ? works.map((work) => (
            <div
              key={work.id}
              role="group"
              aria-label={work.title}
              className="flex flex-col rounded-lg border border-border bg-surface-0 px-1.5 py-1 transition-colors hover:border-border-strong"
            >
              {options.filter((option) => option.work.id === work.id).map(row)}
            </div>
          ))
        : options.map(row)}
    </div>
  )
}

function Row({
  id,
  option,
  active,
  onSelect
}: {
  id: string
  option: LiteratureOption
  active: boolean
  onSelect: (option: LiteratureOption) => void
}): React.JSX.Element {
  const head = option.kind === 'work'

  function onClick(event: MouseEvent<HTMLDivElement>): void {
    // Selecting text in a snippet ends with a click: that must not open the work
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) {
      return
    }
    onSelect(option)
  }

  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-anchor-id={option.key}
      // The head keeps the focus in the input; snippets must stay selectable
      onMouseDown={head ? (e) => e.preventDefault() : undefined}
      onClick={onClick}
      className={`cursor-pointer rounded-md transition-colors ${
        active ? 'bg-surface-2 ring-1 ring-primary' : 'hover:bg-surface-2'
      }`}
    >
      {option.kind === 'work' ? (
        <WorkHead work={option.work} />
      ) : (
        <div className="flex py-1 pl-[38px] pr-2.5 text-sm">
          <SnippetText snippet={option.hit.snippet} semantic={option.hit.kind === 'semantic'} />
        </div>
      )}
    </div>
  )
}

/** Title and byline; a hit in title or author is marked in place. */
function WorkHead({ work }: { work: LiteratureWorkResult }): React.JSX.Element {
  const title = work.hits.find((hit) => hit.field === 'title')
  const author = work.hits.find((hit) => hit.field === 'author')
  const byline = bylineOf(work)
  const titleOnly = work.readability === 'none' && !work.hits.some((hit) => hit.field === 'body')
  return (
    <div className="flex gap-2.5 px-2.5 py-2">
      <BookOpen
        className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary"
        strokeWidth={1.75}
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="break-words text-sm font-semibold text-text-primary">
          {title ? <SnippetText snippet={title.snippet} semantic={false} /> : work.title}
        </span>
        {byline && (
          <span className="text-xs text-text-secondary">
            {author ? (
              <>
                <SnippetText snippet={author.snippet} semantic={false} />
                {work.year !== null && ` · ${work.year}`}
              </>
            ) : (
              byline
            )}
          </span>
        )}
        {titleOnly && (
          <span className="text-xs text-text-tertiary">
            Nicht lesbar – nur Titel und Autor durchsucht
          </span>
        )}
      </div>
    </div>
  )
}
