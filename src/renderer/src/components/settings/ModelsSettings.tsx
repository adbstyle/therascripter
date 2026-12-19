import { useEffect, useState } from 'react'
import type { ModelCatalogEntry } from '../../../../shared/validation/model-catalog-schemas'
import type { ModelDownloadStatus } from '../../../../shared/types/IpcApi'
import { useReconcileEvents } from '../../hooks/useReconcileEvents'
import { useToast } from '../../hooks/useToast'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatBytes } from '../../utils/formatBytes'
import ModelCard from './ModelCard'
import DiarizationPipelineSection from './DiarizationPipelineSection'
import ReconcileEventsBanner from './ReconcileEventsBanner'
import SearchModelCard from './SearchModelCard'

/**
 * Issue #84 / Story E — sort by status (active first, then installed, then
 * missing). Within each bucket, preserve the catalog order. This replaces
 * the previous "Installiert" / "Zum Download verfügbar" sub-headers, which
 * fragmented a small list and hid the disk-reality behind two clicks.
 */
function statusOrder(entry: ModelCatalogEntry): number {
  if (entry.isActive) return 0
  if (entry.isInstalled) return 1
  return 2
}

function sortByStatus(entries: ModelCatalogEntry[]): ModelCatalogEntry[] {
  return [...entries].sort((a, b) => statusOrder(a) - statusOrder(b))
}

export default function ModelsSettings(): React.JSX.Element {
  const toast = useToast()
  const reconcile = useReconcileEvents()
  const [asrModels, setAsrModels] = useState<ModelCatalogEntry[]>([])
  const [diarizationModels, setDiarizationModels] = useState<ModelCatalogEntry[]>([])
  const [nerModels, setNerModels] = useState<ModelCatalogEntry[]>([])
  const [summarizationModels, setSummarizationModels] = useState<ModelCatalogEntry[]>([])
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | undefined>(undefined)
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

  const reload = async (): Promise<void> => {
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
  }

  useEffect(() => {
    reload()
    const unsubscribe = window.api.modelDownload.onStatus((status: ModelDownloadStatus) => {
      if (status.state === 'downloading') {
        setProgress(status.progress.currentModelProgress)
      } else if (status.state === 'complete') {
        setProgress(undefined)
        setDownloadingId(null)
        reload()
      } else if (status.state === 'error') {
        toast.error(status.error)
        setProgress(undefined)
        setDownloadingId(null)
      }
    })
    // Im Hintergrund geladen oder umgestellt (Nachlader, ASR-Standard)
    const unsubscribeChanged = window.api.modelCatalog.onChanged?.(() => {
      reload()
    })
    // Fortschritt und Wartegrund eines Nachladers — nur die Karte ändert sich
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
  }, [toast])

  const handleDownload = async (id: string): Promise<void> => {
    setDownloadingId(id)
    try {
      await window.api.modelCatalog.download(id)
      // download returns the catalog for the model's group only — reload all
      // groups to keep grids in sync regardless of which one triggered the
      // download.
      await reload()
      toast.success('Modell erfolgreich heruntergeladen.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      setDownloadingId(null)
    }
  }

  const handleCancelDownload = async (): Promise<void> => {
    await window.api.modelCatalog.cancelDownload()
    setDownloadingId(null)
    setProgress(undefined)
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
        `"${model.label}" aktiviert. Neue Transkriptionen verwenden ab jetzt dieses Modell — bereits verarbeitete Transkriptionen bleiben unverändert.`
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
        `"${model.label}" deaktiviert. Zukünftige Transkriptionen werden ohne diesen Schritt verarbeitet.`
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
  const sharedActions = {
    onCancelDownload: handleCancelDownload,
    onDelete: (m: ModelCatalogEntry) => setDeleteCandidate(m)
  }

  // Diarization is shipped as a single bundled suite (pyannote-suite). The
  // pipeline picker (3.1 vs community-1) only makes sense when the suite is
  // installed; otherwise the whole pyannote step is unavailable.
  const diarizationSuite = diarizationModels[0] ?? null
  const diarizationInstalled = diarizationSuite?.isInstalled === true

  return (
    <div className="space-y-8">
      {reconcile.events.length > 0 && (
        <ReconcileEventsBanner events={reconcile.events} onDismiss={reconcile.dismiss} />
      )}

      {/* ── Spracherkennung ───────────────────────────────────────────── */}
      <section className="space-y-3">
        <div>
          <h2 className="mb-1 text-lg font-semibold">Spracherkennung</h2>
          <p className="text-sm text-text-secondary">
            Wandelt Audio in Text um. Ein Modellwechsel wirkt sich nur auf neue Transkriptionen aus.
          </p>
        </div>

        <div className="space-y-3">
          {sortByStatus(asrModels).map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              downloading={downloadingId === m.id}
              progress={downloadingId === m.id ? progress : undefined}
              anyBusy={anyBusy}
              onDownload={() => handleDownload(m.id)}
              onCancelDownload={sharedActions.onCancelDownload}
              onDelete={() => sharedActions.onDelete(m)}
              onActivate={() => handleActivate(m)}
            />
          ))}
        </div>
      </section>

      {/* ── Sprechererkennung ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <div>
          <h2 className="mb-1 text-lg font-semibold">Sprechererkennung</h2>
          <p className="text-sm text-text-secondary">
            Trennt verschiedene Gesprächspersonen anhand der Stimmenmerkmale.
          </p>
        </div>

        {diarizationSuite && (
          <ModelCard
            model={diarizationSuite}
            downloading={downloadingId === diarizationSuite.id}
            progress={downloadingId === diarizationSuite.id ? progress : undefined}
            anyBusy={anyBusy}
            deletable={false}
            onDownload={() => handleDownload(diarizationSuite.id)}
            onCancelDownload={sharedActions.onCancelDownload}
            onDelete={() => sharedActions.onDelete(diarizationSuite)}
            onActivate={() => handleActivate(diarizationSuite)}
          />
        )}

        {/* Pipeline-Picker erscheint nur, wenn das pyannote-Bundle installiert ist —
            Wahl-Affordances existieren nicht, wo nichts wählbar ist. */}
        {diarizationInstalled && <DiarizationPipelineSection />}
      </section>

      {/* ── Pseudonymisierung ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <div>
          <h2 className="mb-1 text-lg font-semibold">Pseudonymisierung</h2>
          <p className="text-sm text-text-secondary">
            Erkennt Personen, Orte und andere sensible Entitäten und ersetzt sie durch typisierte
            Platzhalter (z.&nbsp;B. [PERSON&nbsp;1]). DSGVO-rechtlich Pseudonymisierung — die
            Originale bleiben lokal gespeichert, bis Sie die Sitzung selbst löschen.
          </p>
        </div>

        <div className="space-y-3">
          {sortByStatus(nerModels).map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              downloading={downloadingId === m.id}
              progress={downloadingId === m.id ? progress : undefined}
              anyBusy={anyBusy}
              deletable={false}
              onDownload={() => handleDownload(m.id)}
              onCancelDownload={sharedActions.onCancelDownload}
              onDelete={() => sharedActions.onDelete(m)}
              onActivate={() => handleActivate(m)}
            />
          ))}
        </div>
      </section>

      {/* ── Suche (Epic #192) — Statuskarte, kein Aktivieren/Löschen ──── */}
      <section className="space-y-3">
        <div>
          <h2 className="mb-1 text-lg font-semibold">Suche</h2>
          <p className="text-sm text-text-secondary">
            Findet Textstellen in Ihren Sitzungen und PDF-Dokumenten nach ihrer Bedeutung. Gehört
            zur Grundausstattung und wird bei Bedarf im Hintergrund geladen; der Suchindex liegt nur
            auf Ihrem Mac.
          </p>
        </div>
        <SearchModelCard />
      </section>

      {/* ── Zusammenfassung ───────────────────────────────────────────── */}
      <section className="space-y-3">
        <div>
          <h2 className="mb-1 text-lg font-semibold">Zusammenfassung (optional)</h2>
          <p className="text-sm text-text-secondary">
            Lokales Sprachmodell für 2-Satz-Zusammenfassungen am Ende der Verarbeitung. Ohne
            installiertes Modell wird der Schritt geräuschlos übersprungen.
          </p>
        </div>

        <div className="space-y-3">
          {sortByStatus(summarizationModels).map((m) => (
            <ModelCard
              key={m.id}
              model={m}
              downloading={downloadingId === m.id}
              progress={downloadingId === m.id ? progress : undefined}
              anyBusy={anyBusy}
              optional
              onDownload={() => handleDownload(m.id)}
              onCancelDownload={sharedActions.onCancelDownload}
              onDelete={() => sharedActions.onDelete(m)}
              onActivate={() => handleActivate(m)}
              onDeactivate={() => handleDeactivate(m)}
            />
          ))}
        </div>
      </section>

      {deleteCandidate && (
        <ConfirmDialog
          title={`${deleteCandidate.label} löschen?`}
          message={`${formatBytes(deleteCandidate.sizeBytes)} werden freigegeben. Du kannst das Modell später jederzeit erneut herunterladen.`}
          confirmLabel="Löschen"
          destructive
          onConfirm={() => handleDeleteConfirmed(deleteCandidate)}
          onCancel={() => setDeleteCandidate(null)}
        />
      )}
    </div>
  )
}

/** Issue #84 / Story E — exported for unit tests. */
export { sortByStatus }
