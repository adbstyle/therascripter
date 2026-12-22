import { useContext } from 'react'
import { NodeViewWrapper } from '@tiptap/react'
import type { NodeViewProps } from '@tiptap/react'
import { resolveSpeakerName } from '../../../../shared/utils/speakerNames'
import { SpeakerContext } from '../../contexts/SpeakerContext'

/**
 * Speaker name in the transcript. Within a `SpeakerContext` it is a button that
 * opens the choice of people — in the Klartext view too, since an assignment
 * (#257) does not change the text.
 */
export function SpeakerLabelView({ node }: NodeViewProps): React.JSX.Element {
  const actions = useContext(SpeakerContext)
  const { speaker, label } = node.attrs as { speaker: string; label: string }

  if (!actions) {
    return (
      <NodeViewWrapper as="span" className="-ml-[0.27em] inline">
        <span className="inline cursor-default text-sm text-text-tertiary" contentEditable={false}>
          {label}
        </span>
      </NodeViewWrapper>
    )
  }

  const name = resolveSpeakerName(speaker, label, actions.names)

  return (
    <NodeViewWrapper as="span" className="-ml-[0.27em] inline">
      <span
        className="inline cursor-pointer rounded text-sm text-text-tertiary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary"
        contentEditable={false}
        tabIndex={0}
        role="button"
        aria-haspopup="dialog"
        aria-label={`Sprecher ${name}, zuordnen`}
        onClick={(e) => actions.openPicker(speaker, e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            actions.openPicker(speaker, e.currentTarget)
          }
        }}
      >
        {name}
      </span>
    </NodeViewWrapper>
  )
}
