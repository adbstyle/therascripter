import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  ClipboardCopy,
  ExternalLink,
  Search,
  Info,
  Link,
  TableOfContents
} from 'lucide-react'
import { PageBar } from '../components/shell/PageBar'
import { PageContainer } from '../components/shell/PageContainer'
import { EditableSessionTitle } from '../components/review/EditableSessionTitle'
import {
  DeleteButton,
  HeaderIconButton,
  ItemHeader,
  PanelToggle
} from '../components/review/ItemHeader'
import { PanelTabs } from '../components/review/PanelTabs'
import { SidePanelFrame } from '../components/review/SidePanelFrame'
import { ReaderText } from '../components/literature/ReaderText'
import { RemoveWorkDialog } from '../components/literature/RemoveWorkDialog'
import { RestartOcrButton } from '../components/literature/RestartOcrButton'
import { RestartOcrDialog } from '../components/literature/RestartOcrDialog'
import { WorkMetaFields } from '../components/literature/WorkMetaFields'
import { WorkStatus } from '../components/literature/WorkStatus'
import { WorkTocPanel } from '../components/literature/WorkTocPanel'
import { WorkLinkChips } from '../components/literature/WorkLinkChips'
import { WorkLinksPanel } from '../components/literature/WorkLinksPanel'
import { WorkLinksPopover } from '../components/literature/WorkLinksPopover'
import { LinkPopoverButton } from '../components/literature/LinkPopoverButton'
import { useLiteratureText } from '../hooks/useLiteratureText'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useSidePanel } from '../hooks/useSidePanel'
import { useToast } from '../hooks/useToast'
import { useWorkMetaAutosave } from '../hooks/useWorkMetaAutosave'
import { isModalDialogOpen, useNavigation } from '../navigation/navigation'
import { useOwnScrollRestoration } from '../navigation/useScrollRestoration'
import {
  blockIndexAt,
  blocksPlainText,
  buildReaderBlocks,
  focusHighlights,
  resolveLiteratureFocus,
  type ResolvedFocus
} from '../utils/literatureBlocks'
import { bylineOf, unitNameDative } from '../utils/literatureFormat'
import { MAX_LITERATURE_META_CHARS } from '../../../shared/literature-config'
import { paragraphOffset } from '../../../shared/utils/literatureText'
import { PIPELINE_UI_STRINGS } from '../../../shared/constants/pipelineWording'
import type {
  LiteratureFocus,
  LiteratureListItem,
  LiteratureTocEntry
} from '../../../shared/types/Literature'
import { READING_COLUMN } from '../constants/readingColumn'

const BUTTON =
  'flex h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface-0 px-3 text-sm text-text-primary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const LINK =
  'text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '])

const GONE = 'Diese Textstelle gibt es im aktuellen Text nicht mehr.'

interface JumpProps {
  /** Search hit to show; consumed once. */
  focus?: LiteratureFocus
  onFocusConsumed?: () => void
}

const OPEN_ERRORS = {
  'file-missing':
    'Die Originaldatei fehlt. Entfernen Sie das Werk und legen Sie die Datei erneut ab.',
  'no-app': 'Auf Ihrem Mac ist kein Programm für diese Datei eingerichtet.'
} as const

/** Leseseite eines Werks (#278 AK 2–4, 7). */
export default function LiteratureWorkPage({
  workId,
  focus,
  tab,
  onFocusConsumed
}: { workId: string; tab?: 'links' } & JumpProps): React.JSX.Element {
  const { navigate } = useNavigation()
  const work = useLiveQuery<LiteratureListItem | null>(
    () => window.api.literature.get(workId),
    [
      (cb) => window.api.literature.onChanged(() => cb()),
      // Status, Titel und Dossiernamen der Verknüpfungen
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    null
  )

  if (work.data) {
    return (
      <Reader
        key={work.data.id}
        work={work.data}
        focus={focus}
        initialTab={tab}
        onFocusConsumed={onFocusConsumed}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBar title="Werk" />
      <PageContainer>
        {work.loading ? (
          <p className="text-sm text-text-tertiary">Wird geladen …</p>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="text-sm text-text-secondary">
              {work.error
                ? 'Dieses Werk konnte nicht geladen werden.'
                : 'Dieses Werk gibt es nicht mehr.'}
            </p>
            <button type="button" onClick={() => navigate({ kind: 'literature' })} className={LINK}>
              Zur Fachliteratur
            </button>
          </div>
        )}
      </PageContainer>
    </div>
  )
}

function Reader({
  work,
  focus,
  initialTab,
  onFocusConsumed
}: { work: LiteratureListItem; initialTab?: 'links' } & JumpProps): React.JSX.Element {
  const { entryId, back, navigate } = useNavigation()
  const toast = useToast()
  const [removing, setRemoving] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [focusAuthor, setFocusAuthor] = useState(false)
  const authorRef = useRef<HTMLInputElement>(null)
  // null: der erste Tab, mit Inhaltsverzeichnis «Inhalt»
  const [tab, setTab] = useState<'toc' | 'details' | 'links' | null>(initialTab ?? null)
  const [linksOpen, setLinksOpen] = useState(false)
  const scroller = useRef<HTMLDivElement | null>(null)
  const restoration = useOwnScrollRestoration()
  const {
    panelShown,
    overlay,
    togglePanel,
    revealPanel,
    closeOverlay,
    hideOverlay,
    rowRef,
    toggleRef,
    panelRef
  } = useSidePanel()
  // «+n» einer Karte (#279): Leiste zeigen; die Vorgabe gilt einmal, wie `focus`
  const revealLinks = useRef(initialTab === 'links')
  useEffect(() => {
    if (!revealLinks.current) return
    revealLinks.current = false
    revealPanel()
    onFocusConsumed?.()
  }, [revealPanel, onFocusConsumed])
  const meta = useWorkMetaAutosave(work)
  // #290 PC 5 — Ungespeichertes bleibt auch bei ausgeblendeter Leiste sichtbar
  const unsaved = meta.failed || meta.yearError !== null

  // Erste sichtbare Stelle vor einem neuen Text, damit der Leser dort bleibt
  const place = useRef<{ part: number; offset: number } | null>(null)
  const blocksRef = useRef<ReturnType<typeof buildReaderBlocks>>([])
  const { text, failed } = useLiteratureText(work.id, work.textGen, work.hasToc, () => {
    const element = scroller.current
    if (!element) return
    const top = element.getBoundingClientRect().top
    const first = Array.from(element.querySelectorAll<HTMLElement>('p[data-block]')).find(
      (node) => node.getBoundingClientRect().bottom > top
    )
    const block = first && blocksRef.current[Number(first.dataset.block)]
    if (block?.kind === 'paragraph') {
      const [segment] = block.segments
      place.current = { part: segment.part, offset: segment.start }
    }
  })
  const parts = text?.parts
  const blocks = useMemo(
    () => (parts ? buildReaderBlocks(parts, work.format) : []),
    [parts, work.format]
  )
  useLayoutEffect(() => {
    blocksRef.current = blocks
    const kept = place.current
    place.current = null
    const element = scroller.current
    if (!kept || !element) return
    const index = blockIndexAt(blocks, kept.part, kept.offset)
    const node = element.querySelector<HTMLElement>(`[data-block="${index}"]`)
    if (node) {
      element.scrollTop += node.getBoundingClientRect().top - element.getBoundingClientRect().top
    }
  }, [blocks])

  const [announcement, setAnnouncement] = useState('')

  // Sprung zur Fundstelle (#282 AC7): einmal, sobald der Text da ist
  const [hit, setHit] = useState<ResolvedFocus | null>(null)
  const jumpPending = useRef(false)
  const handled = useRef<LiteratureFocus | null>(null)
  useLayoutEffect(() => {
    if (!focus || handled.current === focus) return
    // Kein Text mehr: die Stelle ist weg
    if (work.textGen !== 0 && !text) {
      if (failed) onFocusConsumed?.()
      return
    }
    handled.current = focus
    const found = text && resolveLiteratureFocus(text, focus)
    if (found) {
      jumpPending.current = true
      setHit(found)
      setAnnouncement(`Textstelle gefunden: ${focus.snippet.slice(0, 120)}`)
    } else {
      toast.info(GONE)
      if (scroller.current) scroller.current.scrollTop = 0
    }
    onFocusConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, text, failed, work.textGen])

  const highlights = useMemo(
    () => (hit && text?.gen === hit.passage.gen ? focusHighlights(blocks, hit) : null),
    [hit, text, blocks]
  )
  useLayoutEffect(() => {
    const element = scroller.current
    if (!jumpPending.current || !highlights || !element) return
    jumpPending.current = false
    const target =
      element.querySelector<HTMLElement>('mark.search-hit-term') ??
      element.querySelector<HTMLElement>('[data-search-hit]')
    target?.scrollIntoView?.({ block: 'center' })
    // Der Rahmen lenkte von der Fundstelle ab; mit Tab erscheint er wieder
    element.dataset.quietFocus = ''
    element.focus({ preventScroll: true })
  }, [highlights])

  function clearHit(): void {
    if (hit) setHit(null)
  }

  // Sprung aus dem Inhaltsverzeichnis: kein Treffer, kein Eintrag im Verlauf
  function jumpTo(entry: LiteratureTocEntry): void {
    const element = scroller.current
    if (!element) return
    const part = text?.parts.find((candidate) => candidate.ord === entry.part)
    const offset = paragraphOffset(part?.text ?? '', entry.para)
    const index = blockIndexAt(blocks, entry.part, offset)
    const node = element.querySelector<HTMLElement>(`[data-block="${index}"]`)
    if (!node) return
    clearHit()
    // Die Überlagerung verdeckte die Stelle
    if (overlay) hideOverlay()
    element.scrollTop += node.getBoundingClientRect().top - element.getBoundingClientRect().top
    node.tabIndex = -1
    node.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!focusAuthor || !panelShown) return
    authorRef.current?.focus()
    setFocusAuthor(false)
  }, [focusAuthor, panelShown])

  // Nur der Wechsel zu fertig oder gescheitert wird angesagt, nie der Fortschritt
  const lastState = useRef(work.processing.state)
  useEffect(() => {
    const state = work.processing.state
    if (state === lastState.current) return
    lastState.current = state
    if (state === 'ready') setAnnouncement('Die Verarbeitung ist beendet.')
    if (state === 'failed') setAnnouncement('Die Verarbeitung ist gescheitert.')
  }, [work.processing.state])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (removing || restarting || linksOpen || isModalDialogOpen()) return
      if (overlay && panelShown) {
        closeOverlay()
        return
      }
      back({ fromEntryId: entryId, fallback: { kind: 'literature' } })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [removing, restarting, linksOpen, overlay, panelShown, closeOverlay, back, entryId])

  const hasText = blocks.some((block) => block.kind === 'paragraph')
  const missing = work.textlessCount + work.failedCount
  const ready = work.processing.state === 'ready'
  const toc = hasText ? (text?.toc ?? []) : []

  async function openOriginal(): Promise<void> {
    try {
      const result = await window.api.literature.openOriginal(work.id)
      // `not-found`: die Seite wird ohnehin verlassen
      if (!result.ok && result.reason !== 'not-found') toast.error(OPEN_ERRORS[result.reason])
    } catch (error) {
      console.error('[Fachliteratur] Original konnte nicht geöffnet werden:', error)
      toast.error('Die Originaldatei konnte nicht geöffnet werden.')
    }
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(blocksPlainText(blocks))
    } catch {
      toast.error('Kopieren fehlgeschlagen')
      return
    }
    if (missing === 0) {
      toast.success('Text kopiert.')
      return
    }
    const unit = unitNameDative(work.format, missing).replace('Abschnitten', 'Abschnitte')
    const verb = missing === 1 ? 'fehlt' : 'fehlen'
    toast.success(
      `Text kopiert. ${missing.toLocaleString('de-CH')} ${unit} ohne Text ${verb} darin.`
    )
  }

  async function retry(): Promise<void> {
    try {
      await window.api.literature.retry(work.id)
    } catch (error) {
      console.error('[Fachliteratur] Erneuter Versuch fehlgeschlagen:', error)
      toast.error('Die Verarbeitung konnte nicht neu gestartet werden.')
    }
  }

  async function saveTitle(title: string): Promise<void> {
    try {
      if (title.length > MAX_LITERATURE_META_CHARS) throw new Error('title too long')
      await window.api.literature.update(work.id, { title })
    } catch (error) {
      toast.error('Der Titel konnte nicht gespeichert werden.')
      throw error
    }
  }

  function editByline(): void {
    setTab('details')
    if (!panelShown) togglePanel()
    setFocusAuthor(true)
  }

  function showLinks(): void {
    setTab('links')
    if (!panelShown) togglePanel()
  }

  const originalButton = (
    <button type="button" onClick={() => void openOriginal()} className={BUTTON}>
      <ExternalLink className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      Original öffnen
    </button>
  )

  const restartButton = (
    <RestartOcrButton work={work} className={BUTTON} onClick={() => setRestarting(true)} />
  )
  const failedBuild = work.processing.state === 'failed'

  function body(): React.JSX.Element {
    // D14 — behaltener kurzer Text wird auch bei «nicht lesbar» gezeigt
    if (work.textGen === 0 || (work.readability === 'none' && ready && text && !hasText)) {
      return (
        <div className={`${READING_COLUMN} flex flex-col items-start gap-3 py-6`}>
          {work.readability === 'none' && ready ? (
            <p className="text-sm text-text-primary">Dieses Werk enthält keinen lesbaren Text.</p>
          ) : (
            <>
              <WorkStatus item={work} className="w-full" />
              {!ready && work.processing.state !== 'failed' && (
                <p className="text-sm text-text-secondary">
                  Sie können die Originaldatei schon jetzt öffnen.
                </p>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {originalButton}
            {ready && work.failedCount > 0 && (
              <button type="button" onClick={() => void retry()} className={BUTTON}>
                {PIPELINE_UI_STRINGS.retryButton}
              </button>
            )}
            {(failedBuild || (ready && work.readability === 'none')) && restartButton}
          </div>
        </div>
      )
    }
    if (!text) {
      return (
        <div className={`${READING_COLUMN} py-6`}>
          <p className="text-sm text-text-tertiary" role={failed ? 'alert' : undefined}>
            {failed ? 'Der Text konnte nicht geladen werden.' : 'Wird geladen …'}
          </p>
        </div>
      )
    }
    return (
      <div
        ref={(element) => {
          scroller.current = element
          restoration.ref(element)
        }}
        onScroll={restoration.onScroll}
        onWheel={clearHit}
        onTouchMove={clearHit}
        onBlur={(e) => {
          delete e.currentTarget.dataset.quietFocus
        }}
        onKeyDown={(e) => {
          if (SCROLL_KEYS.has(e.key)) clearHit()
        }}
        role="region"
        aria-label="Text des Werks"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary data-[quiet-focus]:focus-visible:ring-0"
      >
        <div className={`${READING_COLUMN} py-6`}>
          {!ready ? (
            <div className="mb-4 flex flex-col items-start gap-3">
              <WorkStatus item={work} className="w-full" />
              {failedBuild && restartButton}
            </div>
          ) : (
            (work.readability === 'partial' || work.readability === 'none') && (
              <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border-strong bg-surface-1 px-3 py-2">
                <p className="text-sm text-text-secondary">
                  {work.readability === 'none' ? (
                    'Dieses Werk ist nur bruchstückhaft lesbar. Den ganzen Inhalt finden Sie in der Originaldatei.'
                  ) : work.format === 'epub' ? (
                    <>
                      {missing.toLocaleString('de-CH')} von {work.partCount.toLocaleString('de-CH')}{' '}
                      {unitNameDative(work.format, work.partCount)}{' '}
                      {missing === 1
                        ? 'ist ohne Text, zum Beispiel weil er nur Bilder enthält.'
                        : 'sind ohne Text, zum Beispiel weil sie nur Bilder enthalten.'}
                    </>
                  ) : (
                    <>
                      {missing.toLocaleString('de-CH')} von {work.partCount.toLocaleString('de-CH')}{' '}
                      {unitNameDative(work.format, work.partCount)} {missing === 1 ? 'ist' : 'sind'}{' '}
                      ohne Text. Sie finden sie in der Originaldatei.
                    </>
                  )}
                </p>
                <button type="button" onClick={() => void openOriginal()} className={LINK}>
                  Original öffnen
                </button>
                {work.failedCount > 0 && (
                  <button type="button" onClick={() => void retry()} className={LINK}>
                    {PIPELINE_UI_STRINGS.retryButton}
                  </button>
                )}
                {work.readability === 'none' && restartButton}
              </div>
            )
          )}
          <ReaderText blocks={blocks} format={work.format} highlights={highlights} />
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={rowRef} className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ItemHeader
            title={
              <>
                <BookOpen
                  className="h-5 w-5 shrink-0 text-text-tertiary"
                  strokeWidth={1.75}
                  role="img"
                  aria-label="Werk"
                />
                <EditableSessionTitle
                  title={work.title}
                  emptyTitle={work.title}
                  fallback="Ohne Titel"
                  onCommit={saveTitle}
                  className="-ml-[9px] text-base font-semibold text-text-primary"
                />
              </>
            }
            actions={
              <>
                {hasText && (
                  <>
                    <HeaderIconButton
                      label="Im Werk suchen"
                      icon={Search}
                      onClick={() => navigate({ kind: 'literatureSearch', workId: work.id })}
                    />
                    <HeaderIconButton
                      label="Ganzen Text kopieren"
                      icon={ClipboardCopy}
                      onClick={() => void copy()}
                    />
                  </>
                )}
                <HeaderIconButton
                  label="Original öffnen"
                  icon={ExternalLink}
                  onClick={() => void openOriginal()}
                />
                <DeleteButton
                  label="Werk entfernen"
                  title="Werk entfernen"
                  onClick={() => setRemoving(true)}
                />
                <PanelToggle shown={panelShown} onClick={togglePanel} buttonRef={toggleRef} />
              </>
            }
            meta={
              <>
                <button
                  type="button"
                  onClick={editByline}
                  className="text-xs text-text-secondary hover:text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {bylineOf(work) || 'Autor und Jahr ergänzen'}
                </button>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {work.dossiers.length + work.entries.length > 0 && (
                    <WorkLinkChips work={work} onMore={showLinks} inline />
                  )}
                  <LinkPopoverButton
                    label="Verknüpfen"
                    onOpenChange={setLinksOpen}
                    popover={(close) => <WorkLinksPopover work={work} onClose={close} />}
                  />
                </div>
              </>
            }
          />
          {unsaved && !panelShown && (
            <div
              role="alert"
              className="mx-6 mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-sm text-error-text-emphasis"
            >
              <p>Autor und Jahr sind nicht gespeichert.</p>
              <button
                type="button"
                onClick={() => {
                  setTab('details')
                  togglePanel()
                }}
                className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Angaben anzeigen
              </button>
            </div>
          )}
          {body()}
          <p role="status" className="sr-only">
            {announcement}
          </p>
        </div>

        <SidePanelFrame
          isOpen={panelShown}
          overlay={overlay}
          onClose={closeOverlay}
          panelRef={panelRef}
        >
          <PanelTabs
            idPrefix="work-side"
            activeId={tab ?? undefined}
            onChange={setTab}
            tabs={[
              ...(toc.length > 0
                ? [
                    {
                      id: 'toc' as const,
                      label: 'Inhalt',
                      icon: TableOfContents,
                      content: <WorkTocPanel toc={toc} onSelect={jumpTo} />
                    }
                  ]
                : []),
              {
                id: 'details',
                label: 'Angaben',
                icon: Info,
                alert: unsaved ? 'Nicht gespeichert' : undefined,
                // Wer hier schreibt, bleibt hier, auch wenn «Inhalt» erst jetzt dazukommt
                content: (
                  <div onFocus={() => setTab('details')}>
                    <WorkMetaFields item={work} meta={meta} authorRef={authorRef} />
                    {work.format === 'pdf' && <div className="px-4 pb-4">{restartButton}</div>}
                  </div>
                )
              },
              {
                id: 'links',
                label: 'Verknüpfungen',
                icon: Link,
                content: <WorkLinksPanel work={work} />
              }
            ]}
          />
        </SidePanelFrame>
      </div>

      {removing && <RemoveWorkDialog work={work} onClose={() => setRemoving(false)} />}
      {restarting && <RestartOcrDialog work={work} onClose={() => setRestarting(false)} />}
    </div>
  )
}
