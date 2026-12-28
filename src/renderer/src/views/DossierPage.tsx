import { useEffect, useState } from 'react'
import { isModalDialogOpen, useNavigation } from '../navigation/navigation'
import { useSidePanel } from '../hooks/useSidePanel'
import { BookOpen, IdCard, Users } from 'lucide-react'
import { PanelToggle } from '../components/review/ItemHeader'
import { PanelTabs } from '../components/review/PanelTabs'
import { SidePanelFrame } from '../components/review/SidePanelFrame'
import { NestedPageScroll } from '../components/shell/PageScroll'
import { PageBar } from '../components/shell/PageBar'
import { useLiveQuery } from '../hooks/useLiveQuery'
import { useDossierAutosave } from '../hooks/useDossierAutosave'
import { DossierHeader, DossierTitle } from '../components/dossier/DossierHeader'
import { DossierHeaderActions } from '../components/dossier/DossierHeaderActions'
import { DossierTimeline } from '../components/dossier/DossierTimeline'
import { DossierPeople } from '../components/dossier/DossierPeople'
import { DossierLiterature } from '../components/dossier/DossierLiterature'
import { DossierMasterDataForm } from '../components/dossier/DossierMasterDataForm'
import { ConsentBanner } from '../components/ConsentBanner'
import { useRecordingState } from '../contexts/recording'
import { useRecordingDossierIds } from '../hooks/useRecordingDossierIds'
import { dossierLabel } from '../utils/dossierFormat'
import { useAmbiguousDossierNames } from '../stores/dossierNames'
import type { Dossier, DossierListItem } from '../../../shared/types/Dossier'

interface DossierPageProps {
  dossierId: string
}

/**
 * Seite eines Patientendossiers (#204): Kopf mit Name und Aktionen, darunter der
 * Verlauf (`DossierTimeline`, ab #205). Stammdaten mit Autosave und Personen
 * (#257) und verknüpfte Literatur (#279) stehen je in einem Tab der rechten
 * Seitenleiste (#290).
 *
 * Der Kopf zeigt den gespeicherten Stand und lädt bei `dossiers:changed`
 * nach; das Formular hält seinen eigenen Entwurf und wird davon nie
 * überschrieben.
 */
export default function DossierPage({ dossierId }: DossierPageProps): React.JSX.Element {
  const { navigate } = useNavigation()
  const dossier = useLiveQuery<Dossier | null>(
    () => window.api.dossiers.get(dossierId),
    [(cb) => window.api.dossiers.onChanged(() => cb())],
    null
  )
  // Anzahl Einträge aus der Übersichtsabfrage (dieselbe Zählregel wie dort)
  const summary = useLiveQuery<DossierListItem | null>(
    async () => (await window.api.dossiers.list()).find((d) => d.id === dossierId) ?? null,
    [
      (cb) => window.api.dossiers.onChanged(() => cb()),
      (cb) => window.api.sessions.onChanged(() => cb())
    ],
    null
  )
  const autosave = useDossierAutosave(dossier.data)
  const { isRecording, consentDismissed, dismissConsent } = useRecordingState()
  // Zeigt der Verlauf die laufende Aufnahme, gehört der Consent-Hinweis hierher
  // wie auf die Sitzungsliste (#206)
  const recordingDossierIds = useRecordingDossierIds()
  const showsLiveCard = isRecording && recordingDossierIds.includes(dossierId)
  const ambiguous = useAmbiguousDossierNames()
  const { panelShown, overlay, togglePanel, closeOverlay, rowRef, toggleRef, panelRef } =
    useSidePanel()
  const [tab, setTab] = useState<'data' | 'people' | 'literature'>('data')

  // Die Überlagerung schliesst mit Esc; die Seite selbst verlässt Esc nicht
  useEffect(() => {
    if (!overlay || !panelShown) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || isModalDialogOpen()) return
      closeOverlay()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overlay, panelShown, closeOverlay])

  if (dossier.loading && !dossier.data) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageBar title="Patientendossier" />
        <div className="mx-auto w-full max-w-[1240px] p-6">
          <p className="text-sm text-text-tertiary">Wird geladen …</p>
        </div>
      </div>
    )
  }

  if (!dossier.data) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageBar title="Patientendossier" />
        <div className="mx-auto flex w-full max-w-[1240px] flex-col items-start gap-3 p-6">
          <p role="alert" className="text-sm text-text-secondary">
            {dossier.error
              ? 'Dieses Patientendossier konnte nicht geladen werden.'
              : 'Dieses Patientendossier gibt es nicht mehr.'}
          </p>
          <button
            type="button"
            onClick={() => navigate({ kind: 'dossiers' })}
            className="text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Zu allen Patientendossiers
          </button>
        </div>
      </div>
    )
  }

  // Name für Toasts und Hinweise — bei gleichnamigen Dossiers mit Zusatz
  const dossierName = dossierLabel(dossier.data, ambiguous)
  // #290 PC 5 — ein Speicherfehler bleibt sichtbar, auch wenn sein Feld es nicht ist
  const unsaved = autosave?.state.status === 'error'
  const formVisible = panelShown && tab === 'data'

  function showMasterData(): void {
    setTab('data')
    if (!panelShown) togglePanel()
  }

  return (
    <div ref={rowRef} className="relative flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <PageBar
          title={<DossierTitle dossier={dossier.data} />}
          actions={
            <>
              <DossierHeaderActions dossierId={dossierId} dossierName={dossierName} />
              <PanelToggle shown={panelShown} onClick={togglePanel} buttonRef={toggleRef} />
            </>
          }
        />
        <NestedPageScroll className="min-w-0 flex-1">
          <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-6 pb-6 pt-5">
            <DossierHeader
              dossier={dossier.data}
              entryCount={summary.data?.entryCount ?? (summary.loading ? null : 0)}
            />
            {unsaved && !formVisible && (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-sm text-error-text-emphasis"
              >
                <p>Die Stammdaten sind nicht gespeichert.</p>
                <button
                  type="button"
                  onClick={showMasterData}
                  className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  Stammdaten anzeigen
                </button>
              </div>
            )}
            {showsLiveCard && !consentDismissed && <ConsentBanner onDismiss={dismissConsent} />}
            <DossierTimeline dossierId={dossierId} dossierName={dossierName} />
          </div>
        </NestedPageScroll>
      </div>
      <SidePanelFrame
        isOpen={panelShown}
        overlay={overlay}
        onClose={closeOverlay}
        panelRef={panelRef}
      >
        <PanelTabs
          idPrefix="dossier-side"
          activeId={tab}
          onChange={setTab}
          tabs={[
            {
              id: 'data',
              label: 'Stammdaten',
              icon: IdCard,
              alert: unsaved ? 'Nicht gespeichert' : undefined,
              content: autosave && <DossierMasterDataForm autosave={autosave} />
            },
            {
              id: 'people',
              label: 'Personen',
              icon: Users,
              content: <DossierPeople dossierId={dossierId} />
            },
            {
              id: 'literature',
              label: 'Literatur',
              icon: BookOpen,
              content: (
                <DossierLiterature
                  key={dossierId}
                  dossierId={dossierId}
                  dossierName={dossierName}
                />
              )
            }
          ]}
        />
      </SidePanelFrame>
    </div>
  )
}
