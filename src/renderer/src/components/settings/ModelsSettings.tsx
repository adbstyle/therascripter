import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { ModelCatalogEntry } from '../../../../shared/validation/model-catalog-schemas'
import type { ModelDownloadStatus } from '../../../../shared/types/IpcApi'
import { useReconcileEvents } from '../../hooks/useReconcileEvents'
import { useToast } from '../../hooks/useToast'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatBytes } from '../../utils/formatBytes'
import ModelRow from './ModelRow'
import { ModelGroupBox } from './ModelGroupBox'
import { orderModels } from './modelStatus'
import { modelDownload } from '../../stores/modelDownload'
import DiarizationPipelineSection from './DiarizationPipelineSection'
import ReconcileEventsBanner from './ReconcileEventsBanner'
import SearchModelCard from './SearchModelCard'

export default function ModelsSettings(): React.JSX.Element {
  const toast = useToast()
  const reconcile = useReconcileEvents()
  const [asrModels, setAsrModels] = useState<ModelCatalogEntry[]>([])
  const [diarizationModels, setDiarizationModels] = useState<ModelCatalogEntry[]>([])
  const [nerModels, setNerModels] = useState<ModelCatalogEntry[]>([])
  const [summarizationModels, setSummarizationModels] = useState<ModelCatalogEntry[]>([])
  const download = useSyncExternalStore(modelDownload.subscribe, modelDownload.get)
  const downloadingId = download.id
  const [deleteCandidate, setDeleteCandidate] = useState<ModelCatalogEntry | null>(null)

  // Mark reconcile events as seen on mount — the banner stays visible until
  // the user clicks "Verstanden", but the sidebar dot disappears immediately
  // because the user has now reached the surface that explains the change.
  // Dep is the events array (changes when the hook refreshes) + the stable
  // markSeen callback. The `.some` guard short-circuits subsequent runs once
  // every event has transitioned to `seen`.
  const reconcileEvents = reconcile.events
  const reconcileMarkSeen = reconcile.markSeen
  useEffect(() => {
    if (reconcileEvents.some((e) => e.status === 'pending')) {
      reconcileMarkSeen()
    }
  }, [reconcileEvents, reconcileMarkSeen])

  const reload = useCallback(async (): Promise<void> => {
    const [asr, diarization, ner, summarization] = await Promise.all([
      window.api.modelCatalog.list('asr'),
      window.api.modelCatalog.list('diarization'),
      window.api.modelCatalog.list('ner'),
      window.api.modelCatalog.list('summarization')
    ])
    setAsrModels(asr)
    setDiarizationModels(diarization)
    setNerModels(ner)
    setSummarizationModels(summarization)
  }, [])

  // Auch nach dem Ende eines Downloads, den ein früher geöffnetes Fenster
  // gestartet hat
  useEffect(() => {
    reload()
  }, [reload, downloadingId])

  useEffect(() => {
    const unsubscribe = window.api.modelDownload.onStatus((status: ModelDownloadStatus) => {
      if (status.state === 'downloading') {
        modelDownload.set({
          id: status.progress.currentModel,
          progress: status.progress.currentModelProgress
        })
      } else if (status.state === 'complete') {
        modelDownload.set({ id: null })
        reload()
      } else if (status.state === 'error') {
        toast.error(status.error)
        modelDownload.set({ id: null })
      }
    })
    // Im Hintergrund geladen oder umgestellt (Nachlader, ASR-Standard)
    const unsubscribeChanged = window.api.modelCatalog.onChanged?.(() => {
      reload()
    })
    // Fortschritt und Wartegrund eines Nachladers — nur die Zeile ändert sich
    const unsubscribeBackground = window.api.modelCatalog.onBackgroundState?.(({ id, state }) => {
      const patch = (list: ModelCatalogEntry[]): ModelCatalogEntry[] =>
        list.some((m) => m.id === id)
          ? list.map((m) => (m.id === id ? { ...m, backgroundState: state } : m))
          : list
      setAsrModels(patch)
      setDiarizationModels(patch)
      setNerModels(patch)
      setSummarizationModels(patch)
    })
    return () => {
      unsubscribe()
      unsubscribeChanged?.()
      unsubscribeBackground?.()
    }
  }, [toast, reload])

  const handleDownload = async (id: string): Promise<void> => {
    modelDownload.set({ id })
    try {
      await window.api.modelCatalog.download(id)
      // download returns the catalog for the model's group only — reload all
      // groups to keep them in sync regardless of which one triggered the
      // download.
      await reload()
      toast.success('Modell erfolgreich heruntergeladen.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      // Läuft auch, wenn das Fenster inzwischen geschlossen ist
      if (modelDownload.get().id === id) modelDownload.set({ id: null })
    }
  }

  const handleCancelDownload = async (): Promise<void> => {
    await window.api.modelCatalog.cancelDownload()
    modelDownload.set({ id: null })
  }

  const handleDeleteConfirmed = async (model: ModelCatalogEntry): Promise<void> => {
    setDeleteCandidate(null)
    try {
      await window.api.modelCatalog.delete(model.id)
      await reload()
      toast.success(`"${model.label}" gelöscht — ${formatBytes(model.sizeBytes)} freigegeben.`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleActivate = async (model: ModelCatalogEntry): Promise<void> => {
    try {
      await window.api.modelCatalog.setActive(model.group, model.id)
      await reload()
      toast.success(
        `"${model.label}" aktiviert. Neue Einträge verwenden ab jetzt dieses Modell — bereits verarbeitete Einträge bleiben unverändert.`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeactivate = async (model: ModelCatalogEntry): Promise<void> => {
    try {
      await window.api.modelCatalog.clearActive(model.group)
      await reload()
      toast.success(
        `"${model.label}" deaktiviert. Zukünftige Einträge werden ohne diesen Schritt verarbeitet.`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    }
  }

  // Nie zwei Downloads nebeneinander: auch nicht neben einem Nachlader
  const backgroundLoading = [
    ...asrModels,
    ...diarizationModels,
    ...nerModels,
    ...summarizationModels
  ].some((m) => !m.isInstalled && m.backgroundState?.status === 'downloading')
  const anyBusy = downloadingId !== null || backgroundLoading

  // Diarization is shipped as a single bundled suite (pyannote-suite). The
  // pipeline picker (3.1 vs community-1) only makes sense when the suite is
  // installed; otherwise the whole pyannote step is unavailable.
  const diarizationSuite = diarizationModels[0] ?? null
  const diarizationInstalled = diarizationSuite?.isInstalled === true

  const renderRows = (
    models: ModelCatalogEntry[],
    options: { optional?: boolean; deletable?: boolean } = {}
  ): React.JSX.Element[] =>
    orderModels(models).map((m) => (
      <ModelRow
        key={m.id}
        model={m}
        downloading={downloadingId === m.id}
        progress={downloadingId === m.id ? download.progress : undefined}
        busy={anyBusy}
        fixed={!options.optional && models.length === 1 && m.isRequired}
        optional={options.optional}
        deletable={options.deletable}
        onDownload={() => handleDownload(m.id)}
        onCancelDownload={handleCancelDownload}
        onDelete={() => setDeleteCandidate(m)}
        onActivate={() => handleActivate(m)}
        onDeactivate={() => handleDeactivate(m)}
      />
    ))

  return (
    <div className="mt-3 flex flex-col gap-4">
      {reconcile.events.length > 0 && (
        <ReconcileEventsBanner events={reconcile.events} onDismiss={reconcile.dismiss} />
      )}

      <ModelGroupBox
        title="Spracherkennung"
        intro="Wandelt Audio in Text um. Ein Modellwechsel wirkt sich nur auf neue Einträge aus."
      >
        {renderRows(asrModels)}
      </ModelGroupBox>

      <ModelGroupBox
        title="Sprechererkennung"
        intro={
          <>
            Trennt verschiedene Gesprächspersonen anhand der Stimmenmerkmale.
            {diarizationSuite && ` Paket pyannote · ${formatBytes(diarizationSuite.sizeBytes)}.`}
            {diarizationInstalled &&
              ' Wählen Sie, welche Pipeline für neue Aufnahmen verwendet werden soll.'}
          </>
        }
      >
        {/* Die Wahl der Pipeline erscheint nur, wenn das Paket installiert ist */}
        {diarizationInstalled ? (
          <DiarizationPipelineSection busy={anyBusy} />
        ) : (
          renderRows(diarizationModels, { deletable: false })
        )}
      </ModelGroupBox>

      <ModelGroupBox
        title="Pseudonymisierung"
        intro="Erkennt Personen, Orte und andere sensible Entitäten und ersetzt sie durch typisierte Platzhalter (z. B. [PERSON 1]). DSGVO-rechtlich Pseudonymisierung — die Originale bleiben lokal gespeichert, bis Sie die Sitzung selbst löschen."
      >
        {renderRows(nerModels, { deletable: false })}
      </ModelGroupBox>

      {/* Suche (Epic #192): kein Aktivieren und kein Löschen */}
      <ModelGroupBox
        title="Suche"
        intro="Findet Textstellen in Ihren Sitzungen und PDF-Dokumenten nach ihrer Bedeutung. Gehört zur Grundausstattung und wird bei Bedarf im Hintergrund geladen; der Suchindex liegt nur auf Ihrem Mac."
      >
        <SearchModelCard />
      </ModelGroupBox>

      <ModelGroupBox
        title="Zusammenfassung (optional)"
        intro="Lokales Sprachmodell für 2-Satz-Zusammenfassungen am Ende der Verarbeitung. Ohne installiertes Modell wird der Schritt geräuschlos übersprungen."
      >
        {renderRows(summarizationModels, { optional: true })}
      </ModelGroupBox>

      {deleteCandidate && (
        <ConfirmDialog
          title={`${deleteCandidate.label} löschen?`}
          message={`${formatBytes(deleteCandidate.sizeBytes)} werden freigegeben. Sie können das Modell später jederzeit erneut herunterladen.`}
          confirmLabel="Löschen"
          destructive
          onConfirm={() => handleDeleteConfirmed(deleteCandidate)}
          onCancel={() => setDeleteCandidate(null)}
        />
      )}
    </div>
  )
}
