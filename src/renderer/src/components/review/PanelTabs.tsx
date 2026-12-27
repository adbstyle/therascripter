import { useState } from 'react'
import type { ReactNode } from 'react'
import { SecondaryTabs, type SecondaryTab } from '../editor/SecondaryTabs'

export interface PanelTab<TId extends string> extends SecondaryTab<TId> {
  content: ReactNode
  /** Inhalt erst rendern, wenn der Tab sichtbar ist (teure Ansichten ohne Eingaben). */
  lazy?: boolean
}

interface PanelTabsProps<TId extends string> {
  tabs: readonly PanelTab<TId>[]
  idPrefix: string
  /** Gesteuerte Wahl; ohne sie beginnt jede geöffnete Ansicht beim ersten Tab. */
  activeId?: TId
  onChange?: (id: TId) => void
}

/**
 * Tabs und Tab-Inhalte der rechten Seitenleiste (#290), für jede Detailansicht
 * gleich. Alle Inhalte bleiben eingehängt, damit Eingaben den Tabwechsel
 * überstehen. Die Wahl wird nicht gemerkt.
 */
export function PanelTabs<TId extends string>({
  tabs,
  idPrefix,
  activeId,
  onChange
}: PanelTabsProps<TId>): React.JSX.Element {
  const [chosen, setChosen] = useState<TId | null>(null)
  const wanted = activeId ?? chosen
  const active = tabs.some((tab) => tab.id === wanted) ? (wanted as TId) : tabs[0].id

  return (
    <>
      <SecondaryTabs
        tabs={tabs}
        activeId={active}
        onChange={(id) => {
          setChosen(id)
          onChange?.(id)
        }}
        ariaLabel="Bereiche der Übersicht"
        idPrefix={idPrefix}
      />
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${idPrefix}-panel-${tab.id}`}
          aria-labelledby={`${idPrefix}-tab-${tab.id}`}
          tabIndex={0}
          hidden={active !== tab.id}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {(!tab.lazy || active === tab.id) && tab.content}
        </div>
      ))}
    </>
  )
}
