import type { Ref } from 'react'
import { SidePanelFrame } from './SidePanelFrame'
import { SidePanelTabs, type SidePanelTabsProps } from './SidePanelTabs'

interface ReviewSidePanelProps extends SidePanelTabsProps {
  isOpen: boolean
  /**
   * Schmale Textspalte: das Panel liegt als Überlagerung über dem Text statt
   * daneben und hat einen eigenen Schliessen-Knopf.
   */
  overlay?: boolean
  onClose?: () => void
  /** Fokusziel beim Öffnen der Überlagerung. */
  panelRef?: Ref<HTMLDivElement>
}

export function ReviewSidePanel({
  isOpen,
  overlay = false,
  onClose,
  panelRef,
  ...tabs
}: ReviewSidePanelProps): React.JSX.Element {
  return (
    <SidePanelFrame isOpen={isOpen} overlay={overlay} onClose={onClose} panelRef={panelRef}>
      <SidePanelTabs {...tabs} />
    </SidePanelFrame>
  )
}
