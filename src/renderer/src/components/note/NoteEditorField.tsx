import { forwardRef, useCallback, useEffect, useImperativeHandle } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditor } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import type { EditorProps } from '@tiptap/pm/view'
import {
  NOTE_EXTENSIONS,
  literalTokenNumbers,
  parseNoteText,
  serializeNoteClipboard,
  splitPastedBreaks
} from '../../extensions/noteExtensions'
import { resolveSearchFocus, setSearchHighlight } from '../../extensions/searchHighlight'
import { usePlaceholderEditing } from '../../hooks/usePlaceholderEditing'
import { useAnonymizationOverview } from '../../hooks/useAnonymizationOverview'
import { useSelectionToolbar } from '../../hooks/useSelectionToolbar'
import { ChipActionsContext } from '../../contexts/ChipActionsContext'
import { applyExternalDocument } from '../../utils/applyExternalDocument'
import { createChipHistoryGuard } from '../../utils/chipHistoryGuard'
import { useViewMode } from '../../viewMode/useViewMode'
import { READING_COLUMN } from '../../constants/readingColumn'
import { getViewMode } from '../../viewMode/viewModeStore'
import { noteDocChips } from '../../../../shared/utils/noteDocument'
import { SelectionToolbar } from '../editor/SelectionToolbar'
import { BlocklistConfirmDialog } from '../editor/BlocklistConfirmDialog'
import { SidePanelTabs } from '../review/SidePanelTabs'
import type { NoteEditor, NoteEditorState } from '../../stores/noteDrafts'
import type { SessionFocus } from '../../navigation/routes'
import type { EntityMap, ProcessedModelsSnapshot } from '../../../../shared/types'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'

export interface NoteEditorHandle {
  focus: () => void
}

interface NoteEditorFieldProps {
  draft: NoteEditor
  state: NoteEditorState
  /** Fundstelle der Suche, die gezeigt werden soll. */
  focus?: SessionFocus
  /** Die Fundstelle ist gezeigt bzw. gemeldet; sie gilt nur einmal. */
  onFocusConsumed?: () => void
  /** Platz in der Übersicht für die Tabs «Pseudonymisierungen» und «Verarbeitung». */
  panelHost: HTMLElement | null
  /** Nach dem Sprung zur Stelle eines Pseudonyms. */
  onSpotJump?: () => void
  processedAt: string | null
  processedWithModels: ProcessedModelsSnapshot | null
}

const isPlainView = (): boolean => getViewMode() === 'plain'

/**
 * Text einer Notiz mit Platzhaltern wie in einem Dokument (#265 AK 9, PC 1):
 * ohne Platzhalter in beiden Ansichten bearbeitbar, mit Platzhaltern in der
 * Klartext-Ansicht nur lesbar.
 */
export const NoteEditorField = forwardRef<NoteEditorHandle, NoteEditorFieldProps>(
  function NoteEditorField(
    {
      draft,
      state,
      focus,
      onFocusConsumed,
      panelHost,
      onSpotJump,
      processedAt,
      processedWithModels
    },
    ref
  ) {
    const isPlain = useViewMode() === 'plain'
    const hasChips = useMemo(() => noteDocChips(state.document).length > 0, [state.document])
    const locked = isPlain && hasChips
    const editorRef = useRef<Editor | null>(null)
    const containerRef = useRef<HTMLDivElement>(null)
    const entityMapRef = useRef<EntityMap>(state.entityMap)
    const initialDocument = useRef(state.document)
    const shownSeq = useRef(state.documentSeq)
    const shownFocus = useRef<SessionFocus>(undefined)
    const [revision, setRevision] = useState(0)
    const [historyGuard] = useState(createChipHistoryGuard)
    const [markMissing, setMarkMissing] = useState(false)

    const save = useCallback(
      (editor: Editor) => draft.change(editor.getJSON() as TipTapDocument, entityMapRef.current),
      [draft]
    )
    const updateEntityMap = useCallback(
      (updated: EntityMap) => {
        entityMapRef.current = updated
        const editor = editorRef.current
        if (editor && !editor.isDestroyed) save(editor)
        setRevision((n) => n + 1)
      },
      [save]
    )

    const placeholders = usePlaceholderEditing({
      editorRef,
      entityMapRef,
      updateEntityMap,
      isReadOnly: isPlainView,
      reservedNumbers: literalTokenNumbers
    })
    const { handleKeyDown, cancelBlocklistConfirm, blocklistConfirm } = placeholders

    const editorProps = useMemo(
      (): EditorProps => ({
        attributes: {
          class: 'note-editor min-h-[50vh] px-6 py-4 focus:outline-none',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': 'Text der Notiz'
        },
        handleKeyDown,
        clipboardTextParser: (text, _context, _plain, view) =>
          parseNoteText(text, view.state.schema),
        clipboardTextSerializer: serializeNoteClipboard,
        transformPastedHTML: splitPastedBreaks
      }),
      [handleKeyDown]
    )

    const editor = useEditor({
      extensions: NOTE_EXTENSIONS,
      // Regeln statisch in main.css
      injectCSS: false,
      content: initialDocument.current,
      editorProps,
      editable: !locked,
      onUpdate: ({ editor: current, transaction }) => {
        setMarkMissing(false)
        historyGuard.remember(transaction.before)
        save(current)
        placeholders.reconcileAfterPaste(current, transaction)
        setRevision((n) => n + 1)
      },
      onBlur: () => void draft.flush()
    })
    editorRef.current = editor

    useImperativeHandle(ref, () => ({ focus: () => editorRef.current?.view.focus() }), [])

    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed) return
      editor.setEditable(!locked, false)
    }, [editor, locked])

    useEffect(() => {
      if (isPlain) cancelBlocklistConfirm()
    }, [isPlain, cancelBlocklistConfirm])

    // Eine neue, leere Notiz: gleich schreiben können
    useEffect(() => {
      if (editor && !editor.isDestroyed && editor.isEmpty) editor.view.focus()
    }, [editor])

    // Von aussen übernommene Fassung: nur die Differenz, der Cursor bleibt
    useLayoutEffect(() => {
      if (!editor || editor.isDestroyed || state.documentSeq === shownSeq.current) return
      shownSeq.current = state.documentSeq
      const latest = draft.getState()
      entityMapRef.current = latest.entityMap
      historyGuard.remember(editor.state.doc)
      const before = editor.state.doc
      applyExternalDocument(editor, latest.document)
      historyGuard.afterExternal(editor, before)
      setRevision((n) => n + 1)
    }, [editor, draft, historyGuard, state.documentSeq])

    useEffect(() => {
      // Jede Fundstelle einmal: eine spätere Eingabe holt die Markierung nicht zurück
      if (!focus || !editor || editor.isDestroyed || shownFocus.current === focus) return
      shownFocus.current = focus
      const resolved = resolveSearchFocus(editor.state.doc, focus)
      onFocusConsumed?.()
      setMarkMissing(resolved.kind !== 'body')
      if (resolved.kind !== 'body') return
      editor.view.dispatch(setSearchHighlight(editor.state, resolved.spec))
      // Der Cursor steht davor: nichts ist ausgewählt, was ein Tastendruck löschte
      editor.commands.setTextSelection(resolved.scrollPos)
      editor.view.focus()
      const dom = editor.view.nodeDOM(resolved.scrollParagraphPos)
      if (dom instanceof HTMLElement) dom.scrollIntoView?.({ block: 'center' })
    }, [focus, editor, onFocusConsumed])

    const overview = useAnonymizationOverview(editor, revision)
    const toolbar = useSelectionToolbar({
      editor,
      enabled: !isPlain && !blocklistConfirm,
      containerRef,
      // Eine Zeile ist ein Absatz: ein Platzhalter darüber hinaus verbände Zeilen
      singleParagraphOnly: true
    })

    return (
      <ChipActionsContext.Provider value={placeholders.chipActions}>
        {markMissing && (
          <div className={`${READING_COLUMN} pt-4`}>
            <p role="status" className="text-xs text-text-secondary">
              Die gefundene Stelle gibt es in dieser Notiz nicht mehr.
            </p>
          </div>
        )}
        {/* Volle Breite: die Werkzeugleiste folgt dem Loslassen auch neben der Spalte */}
        <div ref={containerRef} className="w-full">
          <div className="relative mx-auto w-full max-w-[70ch]">
            {state.text === '' && (
              <span
                aria-hidden
                className="pointer-events-none absolute left-6 top-4 text-base leading-relaxed text-text-tertiary"
              >
                Schreiben Sie hier Ihre Notiz …
              </span>
            )}
            <EditorContent editor={editor} />
          </div>
        </div>

        {locked && (
          <div className={`${READING_COLUMN} pb-4`}>
            <p className="text-xs text-text-secondary">
              Klartext – Bearbeiten in der pseudonymisierten Ansicht
            </p>
          </div>
        )}

        {panelHost &&
          createPortal(
            <SidePanelTabs
              anonymization={overview}
              editor={editor}
              onJump={onSpotJump}
              readOnly={isPlain}
              onRevert={placeholders.handleBatchRemove}
              onChangeType={placeholders.handleChipChangeType}
              onAddToBlocklist={placeholders.handleChipAddToBlocklist}
              provenance={processedWithModels}
              reviewAt={processedAt}
              audioStats={null}
              provenanceEmptyHint="Zu dieser Notiz ist keine Pseudonymisierung protokolliert."
            />,
            panelHost
          )}

        {toolbar.state && (
          <SelectionToolbar
            anchorRect={toolbar.state.anchorRect}
            multiChipSelectionOnly={toolbar.state.multiChipSelectionOnly}
            onAnonymize={(type) => {
              placeholders.handleAnonymize(type)
              toolbar.hide()
            }}
            onAddToBlocklist={(type) => {
              placeholders.handleAddToBlocklist(type)
              toolbar.hide()
            }}
            onClose={toolbar.hide}
          />
        )}

        {blocklistConfirm && (
          <BlocklistConfirmDialog
            term={blocklistConfirm.term}
            type={blocklistConfirm.type}
            onConfirm={() => void placeholders.handleBlocklistConfirm()}
            onCancel={cancelBlocklistConfirm}
          />
        )}
      </ChipActionsContext.Provider>
    )
  }
)
