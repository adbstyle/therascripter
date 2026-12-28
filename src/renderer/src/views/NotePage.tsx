import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, HatGlasses, NotebookPen } from 'lucide-react'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useNoteEditor } from '../hooks/useNoteEditor'
import { useToast } from '../hooks/useToast'
import { useViewMode } from '../viewMode/useViewMode'
import { useOwnScrollRestoration } from '../navigation/useScrollRestoration'
import { isModalDialogOpen } from '../navigation/navigation'
import { FULL_TIMESTAMP_FORMAT } from '../utils/sessionDates'
import { noteHeadingAndExcerpt } from '../../../shared/utils/noteText'
import { resolvePlaceholders } from '../../../shared/utils/resolvePlaceholders'
import { EditableSessionTitle } from '../components/review/EditableSessionTitle'
import { PageBar } from '../components/shell/PageBar'
import { PageContainer } from '../components/shell/PageContainer'
import {
  CopySplitButton,
  DeleteButton,
  HeaderIconButton,
  ItemHeader,
  PanelToggle
} from '../components/review/ItemHeader'
import { SidePanelFrame } from '../components/review/SidePanelFrame'
import { useSidePanel } from '../hooks/useSidePanel'
import { getViewMode } from '../viewMode/viewModeStore'
import { buildNoteMarkdown, noteMarkdownFileName } from '../../../shared/utils/sessionMarkdown'
import { DossierBadges } from '../components/dossier/DossierBadges'
import { DeleteNoteDialog } from '../components/note/DeleteNoteDialog'
import { READING_COLUMN } from '../constants/readingColumn'
import { NoteEditorField, type NoteEditorHandle } from '../components/note/NoteEditorField'
import { NotePseudonymizationStatus } from '../components/note/NotePseudonymizationStatus'
import { useNotePseudonymization } from '../hooks/useNotePseudonymization'
import { noteDocChips, noteDocText } from '../../../shared/utils/noteDocument'
import type { SessionFocus } from '../navigation/routes'
import type { Note, SetNoteTitleResult } from '../../../shared/types/Note'
import { MAX_STORED_TITLE_CHARS } from '../../../shared/validation/summary-schemas'

interface NotePageProps {
  noteId: string
  /** Fundstelle der Suche, die gezeigt werden soll. */
  focus?: SessionFocus
  /** Die Fundstelle ist gezeigt bzw. gemeldet; sie gilt nur einmal. */
  onFocusConsumed?: () => void
  /** Esc und nach dem Löschen. */
  onBack: () => void
  onOpenDossier: (dossierId: string) => void
}

const BUTTON =
  'flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-surface-0 px-3 py-1.5 text-sm text-text-primary transition-colors hover:bg-surface-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const LINK =
  'text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

/**
 * Seite einer Notiz (#265 AK 3–5/7–9): reiner Text mit Autosave und, von Hand
 * angestossen, Platzhaltern wie in einem Dokument (PC 1).
 */
export default function NotePage({
  noteId,
  focus,
  onFocusConsumed,
  onBack,
  onOpenDossier
}: NotePageProps): React.JSX.Element {
  const note = useLiveQuery<Note | null>(
    () => window.api.notes.get(noteId),
    [
      (cb) => window.api.notes.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    null
  )
  const draft = useNoteEditor(note.data)
  const toast = useToast()
  const viewMode = useViewMode()
  const [deleting, setDeleting] = useState(false)
  const [selectionOpen, setSelectionOpen] = useState(false)
  const fieldRef = useRef<NoteEditorHandle>(null)
  const startRef = useRef<HTMLButtonElement>(null)
  const textScroll = useOwnScrollRestoration()
  const wasBusy = useRef(false)
  const pseudonymization = useNotePseudonymization(noteId)

  const {
    panelShown,
    overlay,
    overlayRef,
    togglePanel,
    closeOverlay,
    hideOverlay,
    rowRef,
    toggleRef,
    panelRef
  } = useSidePanel()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const restoreScrollRef = textScroll.ref
  const setScrollElement = useCallback(
    (element: HTMLDivElement | null) => {
      scrollRef.current = element
      restoreScrollRef(element)
    },
    [restoreScrollRef]
  )
  // Die Überlagerung der Übersicht würde die Stelle eines Pseudonyms verdecken
  const handleSpotJump = useCallback(() => {
    if (!overlayRef.current) return
    hideOverlay()
    scrollRef.current?.focus({ preventScroll: true })
  }, [overlayRef, hideOverlay])
  const [panelHost, setPanelHost] = useState<HTMLDivElement | null>(null)

  // Zwischen Speichern und Neuladen gilt der gespeicherte Titel
  const [savedTitle, setSavedTitle] = useState<(SetNoteTitleResult & { base: Note }) | null>(null)
  // Nicht gespeicherter Titel: bleibt stehen, auch wenn die Notiz neu geladen wird
  const [failedTitle, setFailedTitle] = useState<{ noteId: string; title: string } | null>(null)
  const [titleHit, setTitleHit] = useState(false)
  const loaded = note.data !== null
  useEffect(() => {
    if (!focus || !loaded) return
    setTitleHit(focus.kind === 'title')
    if (focus.kind === 'title') onFocusConsumed?.()
  }, [focus, loaded, onFocusConsumed])

  const busy =
    pseudonymization.state.state === 'waiting' || pseudonymization.state.state === 'running'

  // «Abbrechen» verschwindet mit dem Lauf: der Fokus geht nicht verloren
  useLayoutEffect(() => {
    if (wasBusy.current && !busy && document.activeElement === document.body) {
      startRef.current?.focus()
    }
    wasBusy.current = busy
  }, [busy])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (deleting || selectionOpen || isModalDialogOpen()) return
      // Die Überlagerung schliesst zuerst; erst ein zweites Esc geht zurück.
      if (overlay && panelShown) {
        closeOverlay()
        return
      }
      onBack()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleting, selectionOpen, onBack, overlay, panelShown, closeOverlay])

  if (!note.data || !draft) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageBar title="Notiz" />
        <PageContainer>
          {note.loading || note.data ? (
            <p className="text-sm text-text-tertiary">Wird geladen …</p>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" className="text-sm text-text-secondary">
                {note.error
                  ? 'Diese Notiz konnte nicht geladen werden.'
                  : 'Diese Notiz gibt es nicht mehr.'}
              </p>
              <button type="button" onClick={onBack} className={LINK}>
                Zurück
              </button>
            </div>
          )}
        </PageContainer>
      </div>
    )
  }

  const { editor, state } = draft

  // Der Hinweis verschwindet mit dem Knopf: der Fokus geht zurück in den Text
  function resolveConflict(choose: () => void): void {
    choose()
    fieldRef.current?.focus()
  }
  const { dossiers, createdAt, unchecked } = note.data
  const plain = viewMode === 'plain'
  const hasChips = noteDocChips(state.document).length > 0
  const startLabel = hasChips ? 'Erneut pseudonymisieren' : 'Pseudonymisieren'
  const shownText = plain ? state.text : noteDocText(state.document, 'token')
  // «Pseudonymisiert» nur, wenn der Text seit dem letzten Lauf unverändert ist
  // Ungespeichertes ist noch nicht als geändert vermerkt
  const pseudonymized = hasChips && !unchecked && state.status === 'saved'
  const copyLabel = plain
    ? 'Klartext kopieren'
    : pseudonymized
      ? 'Pseudonymisiert kopieren'
      : 'Text kopieren'
  const fileLabel = plain
    ? 'Klartext als Datei kopieren'
    : pseudonymized
      ? 'Pseudonymisiert als Datei kopieren'
      : 'Text als Datei kopieren'
  // Eigener Titel wie bei Sitzungen; ohne ihn folgt die erste Zeile dem Text
  const stored = savedTitle && savedTitle.base === note.data ? savedTitle : note.data
  const unsavedTitle = failedTitle?.noteId === noteId ? failedTitle.title : null
  const userTitle = unsavedTitle === null ? stored.title : unsavedTitle || null
  const { titleSnapshot } = stored
  const derived = shownText.trim() ? noteHeadingAndExcerpt(shownText).heading : ''
  const plainTitle = userTitle
    ? resolvePlaceholders(userTitle, state.entityMap, titleSnapshot)
    : derived
  const heading = (plain ? plainTitle : (userTitle ?? derived)) || 'Leere Notiz'

  async function saveTitle(next: string): Promise<void> {
    const base = note.data!
    // Sofort anzeigen; bis neu geladen ist, gilt nicht mehr der alte Stand
    setSavedTitle({ base, title: next || null, titleSnapshot })
    setFailedTitle(null)
    try {
      const result = await window.api.notes.setTitle(noteId, next)
      if (result) setSavedTitle({ base, ...result })
    } catch (err) {
      setSavedTitle(null)
      setFailedTitle({ noteId, title: next })
      throw err
    }
  }
  /** Start und Abbrechen: der Fokus bleibt auf dem Knopf. */
  function withFocus(action: () => void): void {
    action()
    startRef.current?.focus()
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(shownText)
      toast.success('Text kopiert')
    } catch {
      toast.error('Kopieren fehlgeschlagen')
    }
  }

  /** Die Notiz als Markdown-Datei, gelesen nach dem Speichern (wie bei Sitzungen). */
  async function copyFile(): Promise<void> {
    const mode = getViewMode()
    try {
      // Erst speichern: die Datei soll den Stand der Seite enthalten
      await editor.flush()
      const latest = editor.getState()
      // Frisch gelesen: das Speichern kann die Notiz eben erst als geändert vermerkt haben
      const fresh = await window.api.notes.get(noteId)
      const full = await Promise.all(dossiers.map((ref) => window.api.dossiers.get(ref.id)))
      const markdown = buildNoteMarkdown({
        createdAt,
        viewMode: mode,
        pseudonymized:
          latest.status === 'saved' &&
          fresh?.unchecked === false &&
          noteDocChips(latest.document).length > 0,
        text: mode === 'plain' ? latest.text : noteDocText(latest.document, 'token'),
        dossiers: full.filter((d) => d !== null)
      })
      await window.api.notes.exportMarkdownFile(noteId, noteMarkdownFileName(createdAt), markdown)
      toast.success('Datei in Zwischenablage kopiert')
    } catch {
      toast.error('Kopieren fehlgeschlagen')
    }
  }

  const status = state.externalText
    ? 'Von einer KI-Anwendung geändert'
    : !state.touched
      ? ''
      : state.status === 'saving'
        ? 'Wird gespeichert …'
        : state.status === 'saved'
          ? 'Gespeichert'
          : 'Nicht gespeichert'

  const aiHint = dossiers.length > 0 && unchecked && state.text.trim() !== ''

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Inhalt und rechte Seitenleiste; die Leiste reicht über die ganze Höhe (#290) */}
      <div ref={rowRef} className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ItemHeader
            titleProps={{
              className: titleHit ? 'search-hit-field' : '',
              'data-search-hit': titleHit ? 'true' : undefined
            }}
            title={
              <>
                <NotebookPen
                  className="h-5 w-5 shrink-0 text-text-tertiary"
                  strokeWidth={1.75}
                  role="img"
                  aria-label="Notiz"
                />
                {/* -9 px: Rand und Innenabstand des Felds, wie bei Sitzungen */}
                <EditableSessionTitle
                  key={noteId}
                  title={userTitle ?? derived}
                  readOnlyText={plain ? plainTitle : null}
                  fallback="Leere Notiz"
                  emptyTitle={derived}
                  onCommit={saveTitle}
                  className="-ml-[9px] text-base font-semibold text-text-primary"
                />
              </>
            }
            actions={
              <>
                <HeaderIconButton
                  label={startLabel}
                  icon={HatGlasses}
                  buttonRef={startRef}
                  disabled={state.text.trim() === ''}
                  busy={busy}
                  onClick={() => {
                    if (!busy) withFocus(pseudonymization.start)
                  }}
                />
                <CopySplitButton
                  viewMode={viewMode}
                  textLabel={copyLabel}
                  onCopyText={() => void copy()}
                  fileLabel={fileLabel}
                  onCopyFile={() => void copyFile()}
                />
                <DeleteButton label="Notiz löschen" onClick={() => setDeleting(true)} />
                <PanelToggle shown={panelShown} onClick={togglePanel} buttonRef={toggleRef} />
              </>
            }
            meta={
              <>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-text-secondary">
                  <CalendarDays className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                  <time dateTime={createdAt}>
                    {FULL_TIMESTAMP_FORMAT.format(new Date(createdAt))}
                  </time>
                </span>
                <DossierBadges
                  kind="note"
                  sessionId={noteId}
                  sessionLabel={heading}
                  dossiers={dossiers}
                  variant="editor"
                  onOpenDossier={onOpenDossier}
                  onOpenChange={setSelectionOpen}
                />
              </>
            }
          >
            {/* Zeile 3: alle Zustände an einer Stelle */}
            <div className="flex items-start justify-between gap-4 pl-14 pr-6 text-xs text-text-secondary">
              <div className="flex min-w-0 flex-wrap items-start gap-x-4">
                {aiHint && (
                  <p className="pb-3">
                    Die KI-Anwendung sieht diese Notiz erst, wenn Sie sie pseudonymisiert haben.
                  </p>
                )}
                <NotePseudonymizationStatus
                  state={pseudonymization.state}
                  outdated={hasChips && unchecked && !busy}
                  // Das Ergebnis gilt nur, solange die Notiz noch so ist
                  current={
                    !unchecked &&
                    pseudonymization.state.count === noteDocChips(state.document).length
                  }
                  onCancel={() => withFocus(pseudonymization.cancel)}
                  onRetry={() => withFocus(pseudonymization.start)}
                />
              </div>
              <p role="status" className="shrink-0 pb-3 text-text-tertiary empty:pb-0">
                {status}
              </p>
            </div>
          </ItemHeader>

          <div
            {...textScroll}
            ref={setScrollElement}
            tabIndex={-1}
            data-testid="note-scroll"
            className="min-h-0 flex-1 overflow-y-auto focus:outline-none"
          >
            {state.conflict && (
              <div className={`${READING_COLUMN} pt-4`}>
                <div
                  role="alert"
                  className="flex flex-col items-start gap-2 rounded-lg border border-border-strong bg-surface-1 px-4 py-3"
                >
                  <p className="text-sm text-text-primary">
                    Diese Notiz wurde inzwischen von einer KI-Anwendung geändert.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => resolveConflict(editor.keepMine)}
                      className={BUTTON}
                    >
                      Meine Fassung behalten
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveConflict(editor.takeTheirs)}
                      className={BUTTON}
                    >
                      Geänderte Fassung übernehmen
                    </button>
                  </div>
                </div>
              </div>
            )}
            {unsavedTitle !== null && (
              <div className={`${READING_COLUMN} pt-4`}>
                <div role="alert" className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-error-text">
                    {unsavedTitle.length > MAX_STORED_TITLE_CHARS
                      ? `Der Titel ist zu lang (höchstens ${MAX_STORED_TITLE_CHARS} Zeichen) und wurde nicht gespeichert.`
                      : 'Der Titel konnte nicht gespeichert werden.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => void saveTitle(unsavedTitle).catch(() => {})}
                    className={LINK}
                  >
                    Erneut versuchen
                  </button>
                </div>
              </div>
            )}
            {state.error && (
              <div className={`${READING_COLUMN} pt-4`}>
                <div role="alert" className="flex flex-wrap items-center gap-3">
                  <p className="text-sm text-error-text">{state.error}</p>
                  <button type="button" onClick={editor.retry} className={LINK}>
                    Erneut versuchen
                  </button>
                </div>
              </div>
            )}
            <NoteEditorField
              key={noteId}
              ref={fieldRef}
              draft={editor}
              state={state}
              focus={focus?.kind === 'title' ? undefined : focus}
              onFocusConsumed={onFocusConsumed}
              panelHost={panelHost}
              onSpotJump={handleSpotJump}
              processedAt={note.data.processedAt}
              processedWithModels={note.data.processedWithModels}
            />
          </div>
        </div>
        <SidePanelFrame
          isOpen={panelShown}
          overlay={overlay}
          onClose={closeOverlay}
          panelRef={panelRef}
        >
          <div ref={setPanelHost} className="flex min-h-0 flex-1 flex-col" />
        </SidePanelFrame>
      </div>

      {deleting && (
        <DeleteNoteDialog
          noteId={noteId}
          dossiers={dossiers}
          onClose={() => setDeleting(false)}
          onDeleted={onBack}
        />
      )}
    </div>
  )
}
