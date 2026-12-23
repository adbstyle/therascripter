import { useCallback, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ArrowLeftRight, ChevronDown } from 'lucide-react'
import { speakerExcerpts } from '../../utils/speakerExcerpts'
import { dossierLabel } from '../../utils/dossierFormat'
import { useAmbiguousDossierNames } from '../../stores/dossierNames'
import { useViewMode } from '../../viewMode/useViewMode'
import { DossierBadges } from '../dossier/DossierBadges'
import type { DossierRef } from '../../../../shared/types/Dossier'
import type { SpeakerView } from '../../../../shared/types/Speakers'

interface SpeakerPanelProps {
  sessionId: string
  sessionLabel: string
  editor: Editor
  /** Zählt Änderungen am Dokument; danach werden die Zitate neu gelesen. */
  updateCounter: number
  view: SpeakerView
  dossiers: DossierRef[]
  /** Sprecher, dessen Auswahl offen ist. */
  openKey: string | null
  onPick: (speakerKey: string, anchor: HTMLElement) => void
  onSwap: (dossierId: string, speakerKeys: [string, string]) => void
  /** Auswahl der Dossiers offen: der Editor hält dann Esc zurück. */
  onAssignOpenChange: (open: boolean) => void
}

/** Tab «Sprecher» der Übersicht (#257): wer spricht, je mit Zitaten und Auswahl. */
export function SpeakerPanel({
  sessionId,
  sessionLabel,
  editor,
  updateCounter,
  view,
  dossiers,
  openKey,
  onPick,
  onSwap,
  onAssignOpenChange
}: SpeakerPanelProps): React.JSX.Element {
  const viewMode = useViewMode()
  const ambiguous = useAmbiguousDossierNames()
  const listRef = useRef<HTMLUListElement>(null)
  const assignRef = useRef<HTMLDivElement>(null)
  const [assignOpen, setAssignOpen] = useState(false)

  const excerpts = useMemo(
    () => speakerExcerpts(editor.getJSON(), viewMode),
    // updateCounter steht für das Dokument des Editors
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, updateCounter, viewMode]
  )

  const { dossierId, speakers } = view
  const dossier = dossiers.find((d) => d.id === dossierId)
  const keys = excerpts.map((excerpt) => excerpt.key)
  const canSwap =
    dossierId !== null &&
    keys.length === 2 &&
    keys.some((key) => speakers[key]?.personId === null) &&
    keys.some((key) => typeof speakers[key]?.personId === 'string')

  const handleAssignOpen = useCallback(
    (open: boolean) => {
      // Mit der ersten Zuordnung verschwindet der Knopf samt Fokus
      if (!open && dossierId !== null && assignRef.current?.contains(document.activeElement)) {
        listRef.current?.querySelector('button')?.focus()
      }
      setAssignOpen(open)
      onAssignOpenChange(open)
    },
    [dossierId, onAssignOpenChange]
  )

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="shrink-0 text-sm font-semibold text-text-primary">Wer spricht?</h2>
        {dossier && (
          <span
            className="truncate text-xs text-text-tertiary"
            title={dossierLabel(dossier, ambiguous)}
          >
            {dossierLabel(dossier, ambiguous)}
          </span>
        )}
      </div>
      <ul ref={listRef} className="flex flex-col gap-4">
        {excerpts.map(({ key, label, quotes }) => {
          const assigned = speakers[key]
          const name = assigned?.name ?? 'Nicht zugeordnet'
          return (
            <li key={key} className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm font-medium text-text-primary">{label}</span>
              {quotes.map((quote, index) => (
                <p key={index} className="break-words text-xs leading-4 text-text-secondary">
                  {`«${quote}»`}
                </p>
              ))}
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => onPick(key, e.currentTarget)}
                  aria-haspopup="dialog"
                  aria-expanded={openKey === key}
                  aria-label={`${label}: ${name}, zuordnen`}
                  title={name}
                  className="flex min-w-0 items-center gap-1 rounded-md border border-border-strong bg-surface-0 px-2 py-1 text-sm text-text-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="truncate">{name}</span>
                  <ChevronDown
                    className="h-3.5 w-3.5 shrink-0 text-text-tertiary"
                    strokeWidth={2}
                    aria-hidden
                  />
                </button>
                {assigned?.source === 'system' && (
                  <span className="shrink-0 text-xs text-text-tertiary">automatisch</span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {canSwap && (
        <button
          type="button"
          onClick={() => onSwap(dossierId, [keys[0], keys[1]])}
          className="flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-sm font-medium text-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          Tauschen
        </button>
      )}
      {(dossierId === null || assignOpen) && (
        <div ref={assignRef}>
          <DossierBadges
            sessionId={sessionId}
            sessionLabel={sessionLabel}
            dossiers={dossiers}
            variant="list"
            onOpenChange={handleAssignOpen}
          />
        </div>
      )}
    </div>
  )
}
