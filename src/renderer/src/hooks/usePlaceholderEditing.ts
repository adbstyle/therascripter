import { useCallback, useMemo, useRef, useState } from 'react'
import { NodeSelection, type Transaction } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import type { Editor } from '@tiptap/core'
import type { ChipActions } from '../contexts/ChipActionsContext'
import {
  batchRemovePlaceholder,
  anonymizeSelectionWithPropagation,
  addToBlocklistRetroactive,
  addToBlocklistFromTerm,
  changeChipTypeForEntity,
  hasChipsWithEntityId,
  extendSelectionAndExtractText,
  reconcileEntityMapWithDoc
} from '../utils/editorCommands'
import { formatPlaceholderToken } from '../../../shared/utils/formatPlaceholderToken'
import type { EntityMap, PlaceholderType } from '../../../shared/types'

/**
 * Fokus für Cmd+Z nach einer Aktion an einem Platzhalter. Nicht zum Cursor
 * scrollen: er steht oft anderswo, und die geprüfte Stelle verschwände.
 */
function focusInPlace(editor: Editor): void {
  editor.commands.focus(undefined, { scrollIntoView: false })
}

interface BlocklistUndoEntry {
  entryId: string
  entityId: string
  term: string
  placeholderType: PlaceholderType
  undone: boolean
}

interface PlaceholderEditingOptions {
  /** Der Editor entsteht erst nach dem Hook: er wird nur über den Ref gelesen. */
  editorRef: React.RefObject<Editor | null>
  entityMapRef: React.RefObject<EntityMap>
  /** Muss stabil sein: übernimmt die Map und stösst das Speichern an. */
  updateEntityMap: (updated: EntityMap) => void
  /** Muss stabil sein: true in der Klartext-Ansicht. */
  isReadOnly: () => boolean
  /** Muss stabil sein: Einträge, deren Nummern belegt sind, ohne in der Map zu stehen. */
  reservedNumbers?: (doc: PMNode) => EntityMap
}

export interface PlaceholderEditing {
  /** Für `editorProps.handleKeyDown`. */
  handleKeyDown: (view: EditorView, event: KeyboardEvent) => boolean
  /** Für `onUpdate`: eingefügte Chips bringen ihre Einträge mit. */
  reconcileAfterPaste: (editor: Editor, transaction: Transaction) => void
  chipActions: ChipActions
  handleBatchRemove: (entityId: string) => void
  handleChipChangeType: (entityId: string, newType: PlaceholderType) => void
  handleChipAddToBlocklist: (
    entityId: string,
    original: string,
    type: PlaceholderType
  ) => Promise<void>
  handleAnonymize: (type: PlaceholderType) => void
  handleAddToBlocklist: (type: PlaceholderType) => void
  blocklistConfirm: { term: string; type: PlaceholderType } | null
  cancelBlocklistConfirm: () => void
  handleBlocklistConfirm: () => Promise<void>
}

/**
 * Platzhalter in einem Editor bearbeiten: Entf auf einem Chip, Rückgängig samt
 * Sperrliste, Aktionen am Chip und an der Auswahl. Gemeinsam für den Review
 * Editor und die Notiz.
 */
export function usePlaceholderEditing({
  editorRef,
  entityMapRef,
  updateEntityMap,
  isReadOnly,
  reservedNumbers
}: PlaceholderEditingOptions): PlaceholderEditing {
  const [blocklistConfirm, setBlocklistConfirm] = useState<{
    term: string
    type: PlaceholderType
  } | null>(null)
  const blocklistUndoStackRef = useRef<BlocklistUndoEntry[]>([])
  const handleBatchRemoveRef = useRef<(entityId: string) => void>(() => {})

  /** Führt eine Aktion mit belegten Nummern aus und entfernt diese aus dem Ergebnis. */
  const numbered = useCallback(
    <T extends { entityMap: EntityMap }>(
      editor: Editor,
      action: (map: EntityMap) => T | null
    ): T | null => {
      const reserved = reservedNumbers?.(editor.state.doc) ?? {}
      const result = action({ ...reserved, ...entityMapRef.current })
      if (!result) return null
      const entityMap = { ...result.entityMap }
      for (const key of Object.keys(reserved)) delete entityMap[key]
      return { ...result, entityMap }
    },
    [entityMapRef, reservedNumbers]
  )

  const handleKeyDown = useCallback(
    (view: EditorView, event: KeyboardEvent): boolean => {
      // Intercept Delete/Backspace on a selected chip for batch removal
      if (event.key === 'Delete' || event.key === 'Backspace') {
        const { selection } = view.state
        if (
          selection instanceof NodeSelection &&
          selection.node.type.name === 'placeholderChip' &&
          editorRef.current
        ) {
          const entityId = selection.node.attrs.entityId as string
          handleBatchRemoveRef.current(entityId)
          return true // Prevent default single-node deletion
        }
      }

      // Track undo/redo for blocklist operations (Cmd+Z / Cmd+Shift+Z / Cmd+Y).
      // toLowerCase covers Cmd+Shift+Z (Shift makes event.key === 'Z' on macOS).
      // 'y' covers Cmd+Y, the alternative redo binding from TipTap StarterKit's
      // UndoRedo extension — and the natural redo on German QWERTZ keyboards.
      const key = event.key.toLowerCase()
      if ((event.metaKey || event.ctrlKey) && (key === 'z' || key === 'y')) {
        const stack = blocklistUndoStackRef.current
        if (stack.length > 0) {
          // Snapshot chip presence before ProseMirror processes the undo/redo
          const snapshot = stack.map((entry, i) => ({
            index: i,
            entityId: entry.entityId,
            hadChips: hasChipsWithEntityId(view.state.doc, entry.entityId)
          }))

          // After ProseMirror processes, compare chip presence
          queueMicrotask(() => {
            if (!editorRef.current) return
            const doc = editorRef.current.state.doc

            for (const snap of snapshot) {
              const hasChipsNow = hasChipsWithEntityId(doc, snap.entityId)
              const stackEntry = stack[snap.index]

              if (snap.hadChips && !hasChipsNow && !stackEntry.undone) {
                // Undo: chips removed → delete blocklist entry from SQLite
                stackEntry.undone = true
                window.api.blocklist.delete(stackEntry.entryId)
                const updated = { ...entityMapRef.current }
                delete updated[stackEntry.entityId]
                updateEntityMap(updated)
              } else if (!snap.hadChips && hasChipsNow && stackEntry.undone) {
                // Redo: chips reappeared → re-add blocklist entry to SQLite
                stackEntry.undone = false
                window.api.blocklist
                  .add(stackEntry.term, stackEntry.placeholderType)
                  .then((newEntry) => {
                    stackEntry.entryId = newEntry.id
                    // Update entityMap after entryId is set to avoid race condition
                    const number = parseInt(stackEntry.entityId.split('-').pop() ?? '0', 10)
                    const updated = { ...entityMapRef.current }
                    updated[stackEntry.entityId] = {
                      original: stackEntry.term,
                      placeholder: formatPlaceholderToken({
                        type: stackEntry.placeholderType,
                        number
                      }),
                      type: stackEntry.placeholderType,
                      source: 'blocklist'
                    }
                    updateEntityMap(updated)
                  })
              }
            }
          })
        }

        // Always-on EntityMap reconciliation: covers manual-flag overwrites
        // whose chips reappear after undo (rebuild direction) AND orphaned
        // entries left behind after a manual-flag overwrite was undone
        // (prune direction). FIFO ordering means the blocklist
        // reconciliation above runs first, so this microtask observes the
        // correct post-reconciliation state.
        queueMicrotask(() => {
          if (!editorRef.current) return
          const next = reconcileEntityMapWithDoc(editorRef.current.state.doc, entityMapRef.current)
          if (next !== null) updateEntityMap(next)
        })
      }

      return false
    },
    [editorRef, entityMapRef, updateEntityMap]
  )

  const reconcileAfterPaste = useCallback(
    (editor: Editor, transaction: Transaction) => {
      // Eingefügte Chips können Entitäten zurückbringen, die seit dem Copy
      // aus der EntityMap entfernt wurden — ohne Eintrag vergäbe
      // getNextNumber ihre Nummer neu (entityId-Kollision).
      const uiEvent = transaction.getMeta('uiEvent')
      if (uiEvent === 'paste' || uiEvent === 'drop') {
        const next = reconcileEntityMapWithDoc(editor.state.doc, entityMapRef.current)
        if (next !== null) updateEntityMap(next)
      }
    },
    [entityMapRef, updateEntityMap]
  )

  /** Handle batch removal of all chips with the given entityId */
  const handleBatchRemove = useCallback(
    (entityId: string) => {
      const editor = editorRef.current
      if (!editor || isReadOnly()) return

      // Sync blocklist undo stack: mark matching entries as undone + delete from SQLite
      for (const entry of blocklistUndoStackRef.current) {
        if (entry.entityId === entityId && !entry.undone) {
          entry.undone = true
          window.api.blocklist.delete(entry.entryId)
        }
      }

      const updated = batchRemovePlaceholder(editor, entityId, entityMapRef.current)
      updateEntityMap(updated)

      focusInPlace(editor)
    },
    [editorRef, isReadOnly, entityMapRef, updateEntityMap]
  )

  /** Handle manual anonymization of the current selection with auto-propagation */
  const handleAnonymize = useCallback(
    (type: PlaceholderType) => {
      const editor = editorRef.current
      if (!editor || isReadOnly()) return

      const result = numbered(editor, (map) => anonymizeSelectionWithPropagation(editor, type, map))
      if (!result) return

      // Orphan cleanup: remove EntityMap entries whose chips were overwritten and
      // have no remaining occurrences in the post-dispatch document.
      const cleaned: EntityMap = { ...result.entityMap }
      for (const oldId of result.overwrittenEntityIds) {
        if (!hasChipsWithEntityId(editor.state.doc, oldId)) {
          delete cleaned[oldId]
        }
      }

      // Sync blocklistUndoStackRef so SQLite stays consistent when overwriting a
      // blocklist-originated chip. The Cmd+Z redo branch in editorProps.handleKeyDown
      // will re-add the SQLite row if the user undoes the overwrite.
      for (const entry of blocklistUndoStackRef.current) {
        if (result.overwrittenEntityIds.has(entry.entityId) && !entry.undone) {
          entry.undone = true
          window.api.blocklist.delete(entry.entryId)
        }
      }

      updateEntityMap(cleaned)
      editor.commands.focus()
    },
    [editorRef, isReadOnly, numbered, updateEntityMap]
  )

  /** Handle "Zur Sperrliste hinzufügen" from context menu — extract term and show confirm dialog */
  const handleAddToBlocklist = useCallback(
    (type: PlaceholderType) => {
      const editor = editorRef.current
      if (!editor || isReadOnly()) return
      const { from, to, empty } = editor.state.selection
      if (empty) return

      const { originalText } = extendSelectionAndExtractText(editor.state, from, to)
      if (!originalText.trim()) return
      setBlocklistConfirm({ term: originalText.trim(), type })
    },
    [editorRef, isReadOnly]
  )

  /**
   * Rewrite every chip with `entityId` under a fresh entityId of `newType`,
   * single transaction = one undo step.
   *
   * If the entity was originally blocklist-sourced, the type change invalidates
   * the SQLite row (which was scoped to the *old* type). The row is deleted +
   * the undo-stack entry marked done, AND the rewritten chips are downgraded
   * to `source: 'manual'` so the chip's source-icon truthfully reflects state.
   * The user can re-add to the blocklist explicitly via the menu if desired.
   */
  const handleChipChangeType = useCallback(
    (entityId: string, newType: PlaceholderType) => {
      const editor = editorRef.current
      if (!editor || isReadOnly()) return

      let blocklistSourced = false
      for (const entry of blocklistUndoStackRef.current) {
        if (entry.entityId === entityId && !entry.undone) {
          blocklistSourced = true
          entry.undone = true
          window.api.blocklist.delete(entry.entryId)
        }
      }

      const result = numbered(editor, (map) =>
        changeChipTypeForEntity(
          editor,
          entityId,
          newType,
          map,
          blocklistSourced ? 'manual' : undefined
        )
      )
      if (!result) return

      updateEntityMap(result.entityMap)
      focusInPlace(editor)
    },
    [editorRef, isReadOnly, numbered, updateEntityMap]
  )

  /**
   * Add a chip's original term to the Sperrliste, then doc-wide rewrite every
   * match (text + chips) of `term` under a fresh blocklist entityId of the
   * chosen type.
   *
   * Order mirrors `handleBlocklistConfirm` (selection-flow): IPC first, then
   * doc mutation, then track for undo/redo. With this ordering Cmd+Z during
   * the IPC await affects only pre-existing edits — the chip mutation has
   * not happened yet — so no SQLite orphan can be produced by a racing undo.
   */
  const handleChipAddToBlocklist = useCallback(
    async (entityId: string, original: string, type: PlaceholderType) => {
      const editor = editorRef.current
      if (!editor || isReadOnly()) return
      const term = original.trim()
      if (!term) return

      // Mark the existing entry undone (it may have come from a prior blocklist
      // entry of a different type — the new entry below supersedes it).
      for (const entry of blocklistUndoStackRef.current) {
        if (entry.entityId === entityId && !entry.undone) {
          entry.undone = true
          window.api.blocklist.delete(entry.entryId)
        }
      }

      const sqlEntry = await window.api.blocklist.add(term, type)
      const result = numbered(editor, (map) => addToBlocklistFromTerm(editor, term, type, map))
      if (!result) {
        // No matches in doc — clean up the SQLite row to keep state consistent.
        window.api.blocklist.delete(sqlEntry.id)
        return
      }

      updateEntityMap(result.entityMap)
      blocklistUndoStackRef.current.push({
        entryId: sqlEntry.id,
        entityId: result.entityId,
        term,
        placeholderType: type,
        undone: false
      })
      focusInPlace(editor)
    },
    [editorRef, isReadOnly, numbered, updateEntityMap]
  )

  /** Handle blocklist confirm dialog — add to SQLite + retroactive scan */
  const handleBlocklistConfirm = useCallback(async () => {
    const editor = editorRef.current
    if (!editor || !blocklistConfirm || isReadOnly()) return
    const { term, type } = blocklistConfirm
    setBlocklistConfirm(null)

    // 1. Add to SQLite blocklist via IPC
    const entry = await window.api.blocklist.add(term, type)

    // 2. Retroactive application in document
    const result = numbered(editor, (map) => addToBlocklistRetroactive(editor, term, type, map))
    if (result) {
      updateEntityMap(result.entityMap)

      // 3. Track for undo/redo
      blocklistUndoStackRef.current.push({
        entryId: entry.id,
        entityId: result.entityId,
        term,
        placeholderType: type,
        undone: false
      })
    }
  }, [editorRef, blocklistConfirm, isReadOnly, numbered, updateEntityMap])

  handleBatchRemoveRef.current = handleBatchRemove

  const chipActions = useMemo<ChipActions>(
    () => ({
      onUndo: handleBatchRemove,
      onChangeType: handleChipChangeType,
      onAddToBlocklist: handleChipAddToBlocklist,
      getOccurrenceCount: (entityId: string) => {
        const editor = editorRef.current
        if (!editor) return 1
        let count = 0
        editor.state.doc.descendants((node) => {
          if (node.type.name === 'placeholderChip' && node.attrs.entityId === entityId) {
            count++
          }
        })
        return count
      }
    }),
    [editorRef, handleBatchRemove, handleChipChangeType, handleChipAddToBlocklist]
  )

  const cancelBlocklistConfirm = useCallback(() => setBlocklistConfirm(null), [])

  return {
    handleKeyDown,
    reconcileAfterPaste,
    chipActions,
    handleBatchRemove,
    handleChipChangeType,
    handleChipAddToBlocklist,
    handleAnonymize,
    handleAddToBlocklist,
    blocklistConfirm,
    cancelBlocklistConfirm,
    handleBlocklistConfirm
  }
}
