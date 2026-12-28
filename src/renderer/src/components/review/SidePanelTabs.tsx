import type { ReactNode } from 'react'
import type { Editor } from '@tiptap/core'
import { BookOpen, Cpu, HatGlasses, MessagesSquare } from 'lucide-react'
import { AnonymizationPanel } from '../editor/AnonymizationPanel'
import { PanelTabs } from './PanelTabs'
import { ProvenancePanel } from './ProvenancePanel'
import type { AnonymizationOverviewData } from '../../hooks/useAnonymizationOverview'
import type { AudioStats, PlaceholderType, ProcessedModelsSnapshot } from '../../../../shared/types'

export interface SidePanelTabsProps {
  /** Issue #203 — Klartext view: list only, no actions that change the session. */
  readOnly?: boolean
  anonymization: AnonymizationOverviewData
  /** Editor und Reaktion auf den Sprung zu einer Stelle eines Pseudonyms. */
  editor: Editor | null
  onJump?: () => void
  onRevert: (entityId: string) => void
  onChangeType: (entityId: string, newType: PlaceholderType) => void
  onAddToBlocklist: (entityId: string, original: string, type: PlaceholderType) => void
  /** Inhalt des Tabs «Sprecher» (#257); ohne Sprecher im Transkript fehlt der Tab. */
  speakers?: ReactNode
  /** Inhalt des Tabs «Literatur» (#279); Notizen haben keinen. */
  literature?: ReactNode
  provenance: ProcessedModelsSnapshot | null
  reviewAt: string | null
  audioStats: AudioStats | null
  provenanceEmptyHint?: string
}

/** Tabs der «Übersicht»: für Sitzungen, Dokumente und Notizen gleich. */
export function SidePanelTabs({
  readOnly = false,
  anonymization,
  editor,
  onJump,
  onRevert,
  onChangeType,
  onAddToBlocklist,
  speakers,
  literature,
  provenance,
  reviewAt,
  audioStats,
  provenanceEmptyHint
}: SidePanelTabsProps): React.JSX.Element {
  return (
    <PanelTabs
      idPrefix="review-side"
      tabs={[
        {
          id: 'anonymization',
          label: 'Pseudonymisierungen',
          icon: HatGlasses,
          badge: anonymization.totalChips,
          content: (
            <AnonymizationPanel
              data={anonymization}
              editor={editor}
              onJump={onJump}
              readOnly={readOnly}
              onRevert={onRevert}
              onChangeType={onChangeType}
              onAddToBlocklist={onAddToBlocklist}
            />
          )
        },
        // An zweiter Stelle: alle drei Tabs sind breiter als die Leiste, der letzte ragt hinaus
        // Liest das ganze Dokument für die Zitate: nur, wenn sichtbar
        ...(speakers
          ? [
              {
                id: 'speakers',
                label: 'Sprecher',
                icon: MessagesSquare,
                content: speakers,
                lazy: true
              }
            ]
          : []),
        {
          id: 'provenance',
          label: 'Verarbeitung',
          icon: Cpu,
          content: (
            <ProvenancePanel
              data={provenance}
              reviewAt={reviewAt}
              audioStats={audioStats}
              emptyHint={provenanceEmptyHint}
            />
          )
        },
        ...(literature
          ? [{ id: 'literature', label: 'Literatur', icon: BookOpen, content: literature }]
          : [])
      ]}
    />
  )
}
