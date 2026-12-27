import { Fragment, memo, useCallback, useEffect, useMemo, useRef } from 'react'
import type { UIEvent } from 'react'
import { BookUser, CalendarDays, History, Loader2 } from 'lucide-react'
import type { SearchSnippet } from '../../../../shared/types/Search'
import type { SpeakerNames } from '../../../../shared/types/Speakers'
import { sessionTitleIn } from '../../viewMode/sessionText'
import { useViewMode } from '../../viewMode/useViewMode'
import {
  dossierIdentification,
  dossierLabel,
  dossierListName,
  entryCountLabel,
  pluralize
} from '../../utils/dossierFormat'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import type { ViewMode } from '../../../../shared/types/ViewMode'
import {
  hitLabel,
  optionId,
  searchRowRenders,
  UNTITLED_DOCUMENT,
  type LiteratureOption,
  type SearchOption
} from './searchOptions'
import { EntryHeader, EntryTime } from '../entry/EntryCard'
import { documentDateLabel, formatDatedTimestamp } from '../../utils/sessionDates'
import { useStartOfToday } from '../../hooks/useStartOfToday'

interface SearchResultsListProps {
  listId: string
  /** Name der Liste für Screenreader. */
  label: string
  options: SearchOption[]
  /** Namen der zugeordneten Sprecher je Sitzung (`useSpeakerNames`). */
  speakerNames: Record<string, SpeakerNames>
  activeKey: string | null
  onSelect: (option: SearchOption) => void
  /** Kopfzeile über den Inhalten anzeigen («Einträge · 3 Treffer»). */
  showDocumentsHeading: boolean
  /** Treffer nach Bedeutung werden noch gesucht (Ladeanzeige nur für diesen Teil). */
  semanticPending: boolean
  /** Mehr Sitzungen getroffen, als die Antwort enthält. */
  truncated: boolean
  /**
   * false (pseudonymisierte Ansicht): Klartext-Ausschnitte lassen sich weder
   * auswählen noch kopieren — kopiert wird immer die gewählte Ansicht (#203).
   */
  selectable: boolean
  /** Zuletzt gemerkte Scroll-Position; wird beim Einhängen wiederhergestellt. */
  initialScrollTop?: number
  /** Jede Scroll-Position (für einen Ref — kein Re-Render). */
  onScrollPosition?: (scrollTop: number) => void
  /** Der USER scrollt selbst (Rad, Wischen, Scrollleiste) — nicht programmatisch. */
  onUserScroll?: () => void
  /** Eigener Scroll-Container (Modal); sonst scrollt die Seite. */
  scrollable: boolean
  /** Inhalt vor den Einträgen innerhalb des Scroll-Bereichs (z. B. «Letzte Suchen»-Kopf). */
  before?: React.ReactNode
  after?: React.ReactNode
}

/**
 * Trefferliste der Suche (#209 AK 7–9, AK 24/25) als `listbox`: Dossiers
 * getrennt und vorn mit «ID · Geburtsdatum», dann je Eintrag eine Karte (wie
 * `EntryCard`) mit Kopf (Titel in der gewählten Ansicht, Zeit) und bis zu drei
 * Fundstellen, beide einzeln auswählbar; Dossiers und Dokumentdatum darunter
 * sind nur Anzeige. Ausschnitte stehen immer im Klartext; exakte Stellen sind
 * markiert, Treffer nach Bedeutung gepunktet.
 *
 * Der Fokus bleibt im Eingabefeld (Combobox mit `aria-activedescendant`);
 * Klicks verschieben ihn deshalb nicht. Zeilen und Gruppen sind memoisiert:
 * Tippen, Scrollen und Pfeiltasten rendern nur, was sich ändert.
 */
export function SearchResultsList({
  listId,
  label,
  options,
  speakerNames,
  activeKey,
  onSelect,
  showDocumentsHeading,
  semanticPending,
  truncated,
  selectable,
  initialScrollTop = 0,
  onScrollPosition,
  onUserScroll,
  scrollable,
  before,
  after
}: SearchResultsListProps): React.JSX.Element {
  const viewMode = useViewMode()
  const today = useStartOfToday()
  const listRef = useRef<HTMLDivElement>(null)
  const scrollRestored = useRef(false)
  // Stabile Auswahl-Funktion für die memoisierten Zeilen
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const select = useCallback((option: SearchOption) => onSelectRef.current(option), [])

  // Rücksprung: dieselbe Stelle der Liste (#209 AK 12)
  useEffect(() => {
    if (scrollRestored.current || !scrollable) return
    scrollRestored.current = true
    if (listRef.current && initialScrollTop > 0) listRef.current.scrollTop = initialScrollTop
  }, [initialScrollTop, scrollable])

  // Beim Rücksprung bleibt die wiederhergestellte Position massgebend
  const restoredKey = useRef(initialScrollTop > 0 ? activeKey : null)

  // Ausgewählten Eintrag sichtbar halten (Pfeiltasten)
  useEffect(() => {
    if (activeKey !== restoredKey.current) restoredKey.current = null
    if (activeKey === null) return
    const index = options.findIndex((o) => o.key === activeKey)
    if (index < 0) return
    const el = document.getElementById(optionId(listId, index))
    if (!el || typeof el.scrollIntoView !== 'function') return
    // Die Fusszeile ist nicht wählbar: bei der letzten Zeile die ganze Karte zeigen
    if (restoredKey.current === null && el.nextElementSibling?.hasAttribute('data-card-footer')) {
      el.parentElement?.scrollIntoView({ block: 'nearest' })
    }
    el.scrollIntoView({ block: 'nearest' })
  }, [activeKey, options, listId])

  const layout = useMemo(() => buildLayout(options), [options])

  return (
    <div
      ref={listRef}
      onScroll={(e: UIEvent<HTMLDivElement>) => onScrollPosition?.(e.currentTarget.scrollTop)}
      onWheel={onUserScroll}
      onTouchMove={onUserScroll}
      onPointerDown={(e) => {
        // Klick auf die Scrollleiste selbst
        if (e.target === e.currentTarget) onUserScroll?.()
      }}
      data-testid="search-results"
      className={`${scrollable ? 'min-h-0 flex-1 overflow-y-auto px-2 pb-2' : ''} ${
        selectable ? '' : 'select-none'
      }`}
    >
      {before}
      <div id={listId} role="listbox" aria-label={label} className="flex flex-col gap-0.5">
        {layout.recent.map(({ option, index }) => (
          <OptionRow
            key={option.key}
            option={option}
            id={optionId(listId, index)}
            active={option.key === activeKey}
            onSelect={select}
            viewMode={viewMode}
          />
        ))}

        {layout.dossiers.length > 0 && (
          <div role="group" aria-labelledby={`${listId}-dossiers`} className="flex flex-col">
            <p
              id={`${listId}-dossiers`}
              className="px-2.5 pb-1 pt-2 text-xs font-semibold text-text-tertiary"
            >
              Patientendossiers
            </p>
            {layout.dossiers.map(({ option, index }) => (
              <OptionRow
                key={option.key}
                option={option}
                id={optionId(listId, index)}
                active={option.key === activeKey}
                onSelect={select}
                viewMode={viewMode}
              />
            ))}
          </div>
        )}

        {showDocumentsHeading && layout.documents.length > 0 && (
          <p
            role="presentation"
            className="px-2.5 pb-1 pt-3 text-xs font-semibold text-text-tertiary"
          >
            Einträge · {pluralize(layout.documents.length, 'Treffer', 'Treffer')}
          </p>
        )}

        {layout.documents.map((group) => (
          <DocumentGroup
            key={group.header.option.key}
            group={group}
            names={speakerNames[group.sessionId]}
            listId={listId}
            activeKey={group.keys.has(activeKey ?? '') ? activeKey : null}
            onSelect={select}
            viewMode={viewMode}
            today={today}
          />
        ))}
      </div>

      {semanticPending && (
        <p
          className="flex items-center gap-2 px-2.5 py-2 text-xs text-text-secondary"
          data-testid="semantic-pending"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} aria-hidden />
          Treffer nach Bedeutung werden gesucht …
        </p>
      )}
      {truncated && (
        <p className="px-2.5 py-2 text-xs text-text-secondary">
          Es gibt weitere Treffer. Angezeigt werden die passendsten — verfeinern Sie die Anfrage, um
          die übrigen zu finden.
        </p>
      )}
      {after}
    </div>
  )
}

/** Options this list renders itself; works and passages are in `LiteratureResults`. */
type EntryOption = Exclude<SearchOption, LiteratureOption>

interface Placed {
  option: EntryOption
  index: number
}

interface DocumentLayout {
  sessionId: string
  header: Placed
  hits: Placed[]
  keys: Set<string>
}

function buildLayout(options: SearchOption[]): {
  recent: Placed[]
  dossiers: Placed[]
  documents: DocumentLayout[]
} {
  const recent: Placed[] = []
  const dossiers: Placed[] = []
  const documents: DocumentLayout[] = []
  options.forEach((option, index) => {
    if (option.kind === 'recent') recent.push({ option, index })
    else if (option.kind === 'dossier') dossiers.push({ option, index })
    else if (option.kind === 'document') {
      documents.push({
        sessionId: option.doc.id,
        header: { option, index },
        hits: [],
        keys: new Set([option.key])
      })
    } else if (option.kind === 'hit') {
      const group = documents[documents.length - 1]
      if (group) {
        group.hits.push({ option, index })
        group.keys.add(option.key)
      }
    }
  })
  return { recent, dossiers, documents }
}

const DocumentGroup = memo(function DocumentGroup({
  group,
  names,
  listId,
  activeKey,
  onSelect,
  viewMode,
  today
}: {
  group: DocumentLayout
  names: SpeakerNames | undefined
  listId: string
  activeKey: string | null
  onSelect: (option: SearchOption) => void
  viewMode: ViewMode
  today: number
}): React.JSX.Element {
  const headerId = `${optionId(listId, group.header.index)}-title`
  return (
    <div
      role="group"
      aria-labelledby={headerId}
      className="mt-1.5 flex flex-col rounded-lg border border-border bg-surface-0 px-1.5 py-1 transition-colors hover:border-border-strong"
    >
      {[group.header, ...group.hits].map(({ option, index }) => (
        <OptionRow
          key={option.key}
          option={option}
          id={optionId(listId, index)}
          titleId={option === group.header.option ? headerId : undefined}
          names={option.kind === 'hit' ? names : undefined}
          today={option.kind === 'document' ? today : undefined}
          active={option.key === activeKey}
          onSelect={onSelect}
          viewMode={viewMode}
        />
      ))}
      {group.header.option.kind === 'document' && (
        <EntryFooter option={group.header.option} onSelect={onSelect} />
      )}
    </div>
  )
})

type DocumentOption = Extract<SearchOption, { kind: 'document' }>

/** Dokumentdatum eines PDF-Dokuments, sonst `null`. */
function documentDateOf(doc: DocumentOption['doc']): string | null {
  return doc.type === 'pdf' ? documentDateLabel(doc) : null
}

/**
 * Fusszeile der Trefferkarte, nur Anzeige (in einer `listbox` sind keine Knöpfe
 * zulässig). Für Screenreader steht derselbe Inhalt im Kopf der Karte.
 */
function EntryFooter({
  option,
  onSelect
}: {
  option: DocumentOption
  onSelect: (option: SearchOption) => void
}): React.JSX.Element | null {
  const ambiguous = useAmbiguousDossierNames()
  const { doc } = option
  const documentDate = documentDateOf(doc)
  if (doc.dossiers.length === 0 && documentDate === null) return null
  return (
    <div
      aria-hidden
      data-card-footer
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSelect(option)}
      className="flex cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pb-1 pl-[38px] pr-2.5 pt-1"
    >
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        {doc.dossiers.map((d) => (
          <span
            key={d.id}
            className="rounded-full border border-border px-2 py-px text-xs leading-4 text-text-secondary"
          >
            {dossierLabel(d, ambiguous)}
          </span>
        ))}
      </span>
      {documentDate !== null && (
        <span className="ml-auto inline-flex items-center gap-1 whitespace-nowrap text-xs text-text-secondary">
          <CalendarDays className="h-3 w-3 shrink-0" strokeWidth={2} />
          {documentDate}
        </span>
      )}
    </div>
  )
}

const OptionRow = memo(function OptionRow({
  option,
  id,
  titleId,
  names,
  today,
  active,
  onSelect,
  viewMode
}: {
  option: EntryOption
  id: string
  titleId?: string
  names?: SpeakerNames
  today?: number
  active: boolean
  onSelect: (option: SearchOption) => void
  viewMode: ViewMode
}): React.JSX.Element {
  searchRowRenders.count++
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      data-anchor-id={option.key}
      // Fokus bleibt im Eingabefeld
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSelect(option)}
      className={`cursor-pointer rounded-md transition-colors ${
        active ? 'bg-surface-2 ring-1 ring-primary' : 'hover:bg-surface-2'
      }`}
    >
      <OptionContent
        option={option}
        titleId={titleId}
        names={names}
        today={today}
        viewMode={viewMode}
      />
    </div>
  )
})

function OptionContent({
  option,
  titleId,
  names,
  today,
  viewMode
}: {
  option: EntryOption
  titleId?: string
  names?: SpeakerNames
  today?: number
  viewMode: ViewMode
}): React.JSX.Element {
  const ambiguous = useAmbiguousDossierNames()
  switch (option.kind) {
    case 'recent':
      return (
        <div className="flex items-center gap-2.5 px-2.5 py-2 text-sm text-text-primary">
          <History className="h-4 w-4 shrink-0 text-text-tertiary" strokeWidth={1.75} aria-hidden />
          <span className="truncate">{option.query}</span>
        </div>
      )
    case 'dossier': {
      const identification = dossierIdentification(option.dossier)
      return (
        <div className="flex items-center gap-2.5 px-2.5 py-2 text-sm">
          <BookUser
            className="h-4 w-4 shrink-0 text-text-tertiary"
            strokeWidth={1.75}
            aria-hidden
          />
          <span className="truncate font-semibold text-text-primary">
            {dossierListName(option.dossier)}
          </span>
          {identification && (
            <span className="truncate text-xs text-text-secondary">{identification}</span>
          )}
          {option.dossier.entryCount !== undefined && (
            <span className="ml-auto shrink-0 text-xs text-text-tertiary">
              {entryCountLabel(option.dossier.entryCount)}
            </span>
          )}
        </div>
      )
    }
    case 'document': {
      const doc = option.doc
      const title = sessionTitleIn(doc, viewMode).trim() || UNTITLED_DOCUMENT
      const documentDate = documentDateOf(doc)
      const meta = [
        ...doc.dossiers.map((d) => dossierLabel(d, ambiguous)),
        ...(documentDate !== null ? [`Dokumentdatum ${documentDate}`] : [])
      ]
      return (
        <div className="px-2.5 py-2">
          <EntryHeader
            kind={doc.type}
            kindLabel={
              doc.type === 'note' ? 'Notiz' : doc.type === 'audio' ? 'Sitzung' : 'PDF-Dokument'
            }
            title={title}
            titleId={titleId}
          >
            <EntryTime
              createdAt={doc.createdAt}
              text={formatDatedTimestamp(doc.createdAt, today ?? 0)}
            />
          </EntryHeader>
          {meta.length > 0 && <span className="sr-only">{meta.join(', ')}</span>}
        </div>
      )
    }
    case 'hit':
      return (
        <div className="flex gap-3 py-1 pl-[38px] pr-2.5 text-sm">
          <span className="w-28 shrink-0 hyphens-auto break-words text-xs leading-5 text-text-tertiary">
            {hitLabel(option.hit, option.doc.type, names)}
          </span>
          <SnippetText snippet={option.hit.snippet} semantic={option.hit.kind === 'semantic'} />
        </div>
      )
  }
}

/** Ausschnitt im Klartext; exakte Stellen markiert, Treffer nach Bedeutung gepunktet. */
export function SnippetText({
  snippet,
  semantic
}: {
  snippet: SearchSnippet
  semantic: boolean
}): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let at = 0
  const marks = [...snippet.marks]
    .filter((m) => m.start >= 0 && m.end > m.start && m.end <= snippet.text.length)
    .sort((a, b) => a.start - b.start)
  for (const mark of marks) {
    if (mark.start < at) continue
    if (mark.start > at) parts.push(snippet.text.slice(at, mark.start))
    parts.push(
      <mark key={mark.start} className="rounded-sm bg-primary-light px-0.5 text-inherit">
        {snippet.text.slice(mark.start, mark.end)}
      </mark>
    )
    at = mark.end
  }
  if (at < snippet.text.length) parts.push(snippet.text.slice(at))
  return (
    <span
      className={`min-w-0 flex-1 leading-5 text-text-primary ${
        semantic ? 'underline decoration-primary decoration-dotted underline-offset-[3px]' : ''
      }`}
    >
      {snippet.truncatedStart && '… '}
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
      {snippet.truncatedEnd && ' …'}
    </span>
  )
}
