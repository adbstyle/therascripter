import { useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { AnonymizationPanel } from '../editor/AnonymizationPanel'
import { SecondaryTabs } from '../editor/SecondaryTabs'
import { ProvenancePanel } from './ProvenancePanel'
import { SidePanelFrame } from './SidePanelFrame'
import type { AnonymizationOverviewData } from '../../hooks/useAnonymizationOverview'
import type { AudioStats, PlaceholderType, ProcessedModelsSnapshot } from '../../../../shared/types'

type TabId = 'anonymization' | 'speakers' | 'provenance'

interface ReviewSidePanelProps {
  isOpen: boolean
  /** Issue #203 — Klartext view: list only, no actions that change the session. */
  readOnly?: boolean
  anonymization: AnonymizationOverviewData
  onRevert: (entityId: string) => void
  onChangeType: (entityId: string, newType: PlaceholderType) => void
  onAddToBlocklist: (entityId: string, original: string, type: PlaceholderType) => void
  /** Inhalt des Tabs «Sprecher» (#257); ohne Sprecher im Transkript fehlt der Tab. */
  speakers?: ReactNode
  provenance: ProcessedModelsSnapshot | null
  reviewAt: string | null
  audioStats: AudioStats | null
  /**
   * Schmale Textspalte: das Panel liegt als Überlagerung über dem Text statt
   * daneben und hat einen eigenen Schliessen-Knopf.
   */
  overlay?: boolean
  onClose?: () => void
  /** Fokusziel beim Öffnen der Überlagerung. */
  panelRef?: Ref<HTMLDivElement>
}

const ID_PREFIX = 'review-side'

export function ReviewSidePanel({
  isOpen,
  readOnly = false,
  anonymization,
  onRevert,
  onChangeType,
  onAddToBlocklist,
  speakers,
  provenance,
  reviewAt,
  audioStats,
  overlay = false,
  onClose,
  panelRef
}: ReviewSidePanelProps): React.JSX.Element {
  const [chosenTab, setActiveTab] = useState<TabId>('anonymization')
  const activeTab = chosenTab === 'speakers' && !speakers ? 'anonymization' : chosenTab

  const tabs = [
    {
      id: 'anonymization' as const,
      label: 'Pseudonymisierungen',
      badge: anonymization.totalChips
    },
    // An zweiter Stelle: alle drei Tabs sind breiter als das Panel, der letzte ragt hinaus
    ...(speakers ? [{ id: 'speakers' as const, label: 'Sprecher' }] : []),
    { id: 'provenance' as const, label: 'Verarbeitung' }
  ]

  return (
    <SidePanelFrame isOpen={isOpen} overlay={overlay} onClose={onClose} panelRef={panelRef}>
      <SecondaryTabs
        tabs={tabs}
        activeId={activeTab}
        onChange={setActiveTab}
        ariaLabel="Bereiche der Übersicht"
        idPrefix={ID_PREFIX}
      />
      <div
        role="tabpanel"
        id={`${ID_PREFIX}-panel-anonymization`}
        aria-labelledby={`${ID_PREFIX}-tab-anonymization`}
        tabIndex={0}
        hidden={activeTab !== 'anonymization'}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <AnonymizationPanel
          data={anonymization}
          readOnly={readOnly}
          onRevert={onRevert}
          onChangeType={onChangeType}
          onAddToBlocklist={onAddToBlocklist}
        />
      </div>
      {speakers && (
        <div
          role="tabpanel"
          id={`${ID_PREFIX}-panel-speakers`}
          aria-labelledby={`${ID_PREFIX}-tab-speakers`}
          tabIndex={0}
          hidden={activeTab !== 'speakers'}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {/* Liest das ganze Dokument für die Zitate: nur, wenn sichtbar */}
          {activeTab === 'speakers' && speakers}
        </div>
      )}
      <div
        role="tabpanel"
        id={`${ID_PREFIX}-panel-provenance`}
        aria-labelledby={`${ID_PREFIX}-tab-provenance`}
        tabIndex={0}
        hidden={activeTab !== 'provenance'}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <ProvenancePanel data={provenance} reviewAt={reviewAt} audioStats={audioStats} />
      </div>
    </SidePanelFrame>
  )
}
