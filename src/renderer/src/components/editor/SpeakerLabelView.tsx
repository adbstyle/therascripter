import { useContext } from 'react'
import { NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import type { KeyboardEvent } from 'react'
import { resolveSpeakerName } from '../../../../shared/utils/speakerNames'
import { SpeakerContext } from '../../contexts/SpeakerContext'

/**
 * Whether a key pressed on the name would edit the transcript: ProseMirror does
 * not see it, but Chromium still applies it at the caret of the surrounding
 * editor. With a text selection (a drag starting on a name leaves the focus
 * there) the key is meant for that selection and stays allowed.
 */
function wouldEdit(event: KeyboardEvent, selectionEmpty: boolean): boolean {
  if (!selectionEmpty) return false
  const { key, metaKey } = event
  if (key === 'Backspace' || key === 'Delete') return true
  if (metaKey) return ['x', 'v'].includes(key.toLowerCase())
  // Ctrl+H, Ctrl+D, Ctrl+K … delete on macOS too
  return key.length === 1 || key === 'Dead'
}

/**
 * Speaker name in the transcript. Within a `SpeakerContext` it is a button that
 * opens the choice of people — in the Klartext view too, since an assignment
 * (#257) does not change the text.
 */
export function SpeakerLabelView({ node, editor, getPos }: NodeViewProps): React.JSX.Element {
  const actions = useContext(SpeakerContext)
  const { speaker, label } = node.attrs as { speaker: string; label: string }

  if (!actions) {
    return (
      <NodeViewWrapper as="span" className="inline">
        <span
          className="inline cursor-default text-sm font-semibold text-text-primary"
          contentEditable={false}
        >
          {label}
        </span>
      </NodeViewWrapper>
    )
  }

  const { names, automaticKeys, openPicker } = actions
  const name = resolveSpeakerName(speaker, label, names)
  const spokenName = automaticKeys.includes(speaker) ? `${name}, automatisch` : name

  function open(anchor: HTMLElement): void {
    // The editor continues here after a choice — not at a selection made elsewhere
    const pos = getPos()
    if (pos !== undefined) editor.commands.setTextSelection(pos + node.nodeSize)
    openPicker(speaker, anchor)
  }

  return (
    <NodeViewWrapper as="span" className="inline">
      <span
        className="inline cursor-pointer rounded text-sm font-semibold text-text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary"
        contentEditable={false}
        tabIndex={0}
        role="button"
        aria-haspopup="dialog"
        aria-label={`Sprecher ${spokenName}, zuordnen`}
        onClick={(e) => open(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            open(e.currentTarget)
          } else if (wouldEdit(e, editor.state.selection.empty)) {
            e.preventDefault()
          }
        }}
      >
        {name}
      </span>
    </NodeViewWrapper>
  )
}
