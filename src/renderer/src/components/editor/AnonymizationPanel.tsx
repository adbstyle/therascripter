import { useCallback, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ArrowDown, ArrowUp, MoreHorizontal, Undo2 } from 'lucide-react'
import type { EntitySource, PlaceholderType } from '../../../../shared/types'
import { CHIP_STYLES, SOURCE_LABELS, formatPlaceholderLabel } from '../../constants/editorConstants'
import type {
  AnonymizationOverviewData,
  AnonymizedIdentity
} from '../../hooks/useAnonymizationOverview'
import { useChipSpots } from '../../hooks/useChipSpots'
import type { ActionPopoverCloseReason } from './ActionPopover'
import { ChipActionMenu } from './ChipActionMenu'
import { tooltip } from '../tooltip/tooltip'

interface AnonymizationPanelProps {
  data: AnonymizationOverviewData
  /** Editor, in dem die Stellen gezeigt werden. */
  editor: Editor | null
  /** Nach einem Sprung zu einer Stelle. */
  onJump?: () => void
  /** Issue #203 — Klartext view: identities without the actions that change them. */
  readOnly?: boolean
  onRevert: (entityId: string) => void
  onChangeType: (entityId: string, newType: PlaceholderType) => void
  onAddToBlocklist: (entityId: string, original: string, type: PlaceholderType) => void
}

const ENTRY_BUTTON =
  'relative flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-secondary transition-colors hover:bg-surface-3 hover:text-text-primary focus-visible:bg-surface-3 focus-visible:text-text-primary focus-visible:outline-none'

/**
 * Pseudonymisierungs-Liste — content-only. The outer side-panel chrome
 * (width transition, border, surface) and the tab strip with the count
 * badge live in `ReviewSidePanel`. This component renders only the
 * scrollable list body.
 */
export function AnonymizationPanel({
  data,
  editor,
  onJump,
  readOnly = false,
  onRevert,
  onChangeType,
  onAddToBlocklist
}: AnonymizationPanelProps): React.JSX.Element {
  const { spots, step } = useChipSpots(editor, onJump)

  if (data.totalIdentities === 0) {
    return (
      <p className="px-3 py-8 text-center text-sm text-text-tertiary">Keine Pseudonymisierungen</p>
    )
  }

  return (
    <div className="flex flex-col gap-1 p-3">
      {data.groups
        .flatMap((group) => group.identities)
        .map((identity) => (
          <IdentityRow
            key={identity.entityId}
            identity={identity}
            activeSpot={spots?.entityId === identity.entityId ? spots.active : null}
            onStep={step}
            readOnly={readOnly}
            onRevert={onRevert}
            onChangeType={onChangeType}
            onAddToBlocklist={onAddToBlocklist}
          />
        ))}
      <p role="status" className="sr-only">
        {spots && `Stelle ${spots.active + 1} von ${spots.positions.length}`}
      </p>
    </div>
  )
}

function IdentityRow({
  identity,
  activeSpot,
  onStep,
  readOnly,
  onRevert,
  onChangeType,
  onAddToBlocklist
}: {
  identity: AnonymizedIdentity
  /** Index der gezeigten Stelle; null, wenn dieser Eintrag nicht gewählt ist. */
  activeSpot: number | null
  onStep: (entityId: string, delta: 1 | -1) => void
  readOnly: boolean
  onRevert: (entityId: string) => void
  onChangeType: (entityId: string, newType: PlaceholderType) => void
  onAddToBlocklist: (entityId: string, original: string, type: PlaceholderType) => void
}): React.JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null)
  const chipStyle = CHIP_STYLES[identity.type] ?? CHIP_STYLES.SONSTIGES
  const displayLabel = formatPlaceholderLabel(identity.type, identity.number)

  /*
   * Disable "Zur Sperrliste hinzufügen" only when EVERY variant is already
   * blocklisted. A mixed-source identity (one variant NER, one blocklist) must
   * stay enabled so the user can promote the still-NER variants — the
   * canonical-add term then comes from `canonicalNonBlocklistVariant`, which
   * also avoids creating a duplicate Sperrliste row for the blocklisted text.
   */
  const entitySource: EntitySource = identity.allVariantsBlocklisted ? 'blocklist' : 'ner'
  const addToBlocklistTerm =
    identity.canonicalNonBlocklistVariant?.text ?? identity.canonicalVariant.text

  const openMenu = useCallback(() => {
    if (!triggerRef.current) return
    setMenuRect(triggerRef.current.getBoundingClientRect())
  }, [])

  const closeMenu = useCallback((reason: ActionPopoverCloseReason) => {
    setMenuRect(null)
    /*
     * Only refocus the trigger on dismissal (Escape, outside click, Tab).
     * On activation the ReviewEditor handler owns focus — it dispatches the
     * doc mutation and calls editor.commands.focus(), possibly after an
     * `await` for the IPC in handleChipAddToBlocklist. Refocusing here would
     * race the async path and steal focus from the editor, leaving Cmd+Z
     * bound to the wrong target (Postcondition #4).
     */
    if (reason === 'dismissed') triggerRef.current?.focus()
  }, [])

  const menuOpen = menuRect !== null
  const selected = activeSpot !== null
  const count = identity.totalCount
  const names = [...new Set(identity.variants.map((v) => v.text).filter(Boolean))].join(', ')
  const sources = [...new Set(identity.variants.map((v) => v.source))]

  return (
    <div
      className={`group relative rounded-lg px-1.5 py-1 hover:bg-surface-2 ${selected || menuOpen ? 'bg-surface-2' : ''}`}
    >
      {/* after:inset-0: der ganze Eintrag ist die Klickfläche, die anderen Knöpfe liegen darüber */}
      <button
        type="button"
        className="flex w-full items-start gap-2 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary"
        aria-current={selected || undefined}
        onClick={() => onStep(identity.entityId, 1)}
      >
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${chipStyle}`}>
          {displayLabel}
        </span>
        <span className="min-w-0 flex-1 text-sm text-text-primary [overflow-wrap:anywhere]">
          {/* select-none: originals must not ride along on a native ⌘A + ⌘C in
              the pseudonymized view (#203 AK 9) */}
          <span className="select-none" data-original>
            {names}
          </span>
          {sources.map((source) => {
            const info = SOURCE_LABELS[source] ?? SOURCE_LABELS.ner
            return (
              <info.icon
                key={source}
                className="ml-1 inline-block h-3.5 w-3.5 align-[-2px] text-text-tertiary"
                strokeWidth={1.75}
                role="img"
                aria-label={info.label}
              />
            )
          })}
        </span>
        <span className="sr-only">, zur Stelle im Text</span>
      </button>
      <div className="flex h-7 items-center gap-0.5 text-xs tabular-nums text-text-secondary">
        <span className="min-w-24">
          {selected && count > 1 ? `${activeSpot + 1} von ` : ''}
          {count === 1 ? '1 Stelle' : `${count} Stellen`}
        </span>
        {count > 1 && (
          <>
            <button
              type="button"
              className={ENTRY_BUTTON}
              onClick={() => onStep(identity.entityId, -1)}
              aria-label={`Vorherige Stelle von ${displayLabel}`}
              {...tooltip('Vorherige Stelle')}
            >
              <ArrowUp className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
            <button
              type="button"
              className={ENTRY_BUTTON}
              onClick={() => onStep(identity.entityId, 1)}
              aria-label={`Nächste Stelle von ${displayLabel}`}
              {...tooltip('Nächste Stelle')}
            >
              <ArrowDown className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          </>
        )}
        {!readOnly && (
          <div
            className={`relative ml-auto flex items-center gap-0.5 group-focus-within:opacity-100 group-hover:opacity-100 ${selected || menuOpen ? 'opacity-100' : 'opacity-0'}`}
          >
            <button
              ref={triggerRef}
              type="button"
              className={ENTRY_BUTTON}
              onClick={openMenu}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`Weitere Aktionen für ${displayLabel}`}
              {...tooltip('Weitere Aktionen')}
            >
              <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            </button>
            <button
              type="button"
              className={ENTRY_BUTTON}
              onClick={() => onRevert(identity.entityId)}
              aria-label={`Pseudonym ${displayLabel} rückgängig machen`}
              {...tooltip('Pseudonym rückgängig machen')}
            >
              <Undo2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {menuRect && !readOnly && (
        <ChipActionMenu
          anchorRect={menuRect}
          entityId={identity.entityId}
          entityType={identity.type}
          entityNumber={identity.number}
          entitySource={entitySource}
          original={addToBlocklistTerm}
          occurrenceCount={identity.totalCount}
          onUndo={onRevert}
          onChangeType={onChangeType}
          onAddToBlocklist={onAddToBlocklist}
          onClose={closeMenu}
          showUndoItem={false}
        />
      )}
    </div>
  )
}
