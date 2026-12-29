import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { isModalDialogOpen, useNavigation } from '../navigation/navigation'
import { useRecordingState } from './recording'
import { useToast } from '../hooks/useToast'
import { NewDossierDialog } from '../components/dossier/NewDossierDialog'
import type { Dossier } from '../../../shared/types/Dossier'
import { dossierLabel } from '../utils/dossierFormat'
import { getAmbiguousDossierNames } from '../stores/dossierNames'
import { cancelLiveCardFocus, requestLiveCardFocus } from '../stores/liveCardFocus'
import {
  PDF_IMPORT_FAILED,
  pdfImportNotice,
  recordingNotAssignedNotice
} from '../utils/dossierAssignmentNotice'
import {
  LITERATURE_IMPORT_FAILED,
  literatureAddedNotice,
  literatureFailedNotice
} from '../utils/literatureImportNotice'
import { setImportFailures } from '../stores/literatureImport'
import { requestReveal } from '../stores/overviews'
import { MAX_LITERATURE_IMPORT_FILES } from '../../../shared/literature-config'
import type { LiteratureImportResult } from '../../../shared/types/Literature'
import {
  WorkspaceActionsContext,
  type ImportPdfOptions,
  type StartRecordingOptions,
  type WorkspaceActions
} from './workspaceActions'

/**
 * Aktionen, die mehrere Stellen der Shell auslösen (Seitenkopf, Seitenleiste,
 * Ziehen und Ablegen). Die Listen laden danach selbst über `sessions:changed`
 * nach — ein manueller Refresh ist nicht nötig.
 */
export function WorkspaceActionsProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { navigate, entryId } = useNavigation()
  // Für Abläufe nach einem `await`: die Seite, die gerade offen ist
  const currentEntry = useRef(entryId)
  useLayoutEffect(() => {
    currentEntry.current = entryId
  }, [entryId])
  const { isRecording, sessionId: recordingId, startRecording: start } = useRecordingState()
  const toast = useToast()
  const [isImporting, setIsImporting] = useState(false)
  const [newDossierOpen, setNewDossierOpen] = useState(false)
  const importingRef = useRef(false)
  // Ohne Dossier führt der Aufnahmestart zur Sitzungsliste, dort lebt die
  // Live-Karte. Mit Dossier (#206) bleibt die App auf dessen Seite, deren
  // Verlauf die Live-Karte zeigt.
  const navigateOnStart = useRef(true)

  /** Name für einen Hinweis: vom Aufrufer, sonst nachgeschlagen (null, wenn gelöscht). */
  const nameOf = useCallback(
    async (dossierId: string, known: string | undefined): Promise<string | null> => {
      if (known) return known
      try {
        const dossier = await window.api.dossiers.get(dossierId)
        return dossier ? dossierLabel(dossier, getAmbiguousDossierNames()) : null
      } catch {
        return null
      }
    },
    []
  )

  const startRecording = useCallback(
    async (options: StartRecordingOptions = {}) => {
      const { dossierId, dossierName } = options
      navigateOnStart.current = dossierId === undefined
      // Fokus auf «Aufnahme stoppen», sobald die Live-Karte erscheint
      requestLiveCardFocus()
      const result = dossierId ? await start({ dossierId }) : await start()
      if (!result) cancelLiveCardFocus()
      // #206 AK 2 — die Aufnahme läuft, aber ohne Zuordnung: sagen, welche
      // (Zeitpunkt der Sitzung aus dem Main-Prozess, wie in ihrem Titel)
      if (dossierId && result?.assignment === 'failed') {
        const startedAt = new Date(result.createdAt)
        toast.error(recordingNotAssignedNotice(startedAt, await nameOf(dossierId, dossierName)), {
          durationMs: 10_000
        })
      }
    },
    [start, toast, nameOf]
  )

  const wasRecording = useRef(isRecording)
  useEffect(() => {
    if (isRecording && !wasRecording.current && navigateOnStart.current) {
      navigate({ kind: 'sessions' })
    }
    wasRecording.current = isRecording
  }, [isRecording, navigate])

  // Beendet (Knopf, Tray, Auto-Stopp): die Übersicht darf die Aufnahme nicht verbergen
  const finishedRecording = useRef<string | null>(null)
  useEffect(() => {
    if (isRecording) {
      if (recordingId) finishedRecording.current = recordingId
    } else if (finishedRecording.current) {
      requestReveal('entries', finishedRecording.current)
      finishedRecording.current = null
    }
  }, [isRecording, recordingId])

  const importPdfs = useCallback(
    async (filePaths?: string[], options: ImportPdfOptions = {}) => {
      if (importingRef.current) return
      importingRef.current = true
      const { dossierId, dossierName } = options
      try {
        const paths = filePaths ?? (await window.api.import.showPDFDialog())
        if (paths.length === 0) return
        setIsImporting(true)
        const startEntry = currentEntry.current
        const result = dossierId
          ? await window.api.import.pdf(paths, { dossierId })
          : await window.api.import.pdf(paths)
        // #206 AK 2, Review #225 — nicht zugeordnete PDFs beim Titel nennen,
        // fehlgeschlagene samt Grund; ohne Dossier gibt es kein «nicht zugeordnet»
        const unassignedTitles = dossierId ? result.unassigned.map((u) => u.title) : []
        const notice = pdfImportNotice({
          importedCount: result.sessions.length,
          unassignedTitles,
          failed: result.failed,
          dossierName:
            dossierId && unassignedTitles.length > 0 ? await nameOf(dossierId, dossierName) : null
        })
        if (notice) toast.error(notice, { durationMs: 10_000 })

        const ids = result.sessions.map((s) => s.id)
        if (ids.length === 0) return
        requestReveal('entries', ids)
        // Wie beim Aufnahmestart zur neuen Karte unter «Einträge» — ausser die
        // Seite des Dossiers zeigt sie schon, ein Dialog ist offen, oder der User
        // hat während des Kopierens die Seite gewechselt
        const onDossierPage = dossierId !== undefined && result.unassigned.length < ids.length
        const movedOn = currentEntry.current !== startEntry
        if (!onDossierPage && !movedOn && !isModalDialogOpen()) {
          navigate({ kind: 'sessions' }, { targetAnchorId: ids[ids.length - 1] })
        }
      } catch (error) {
        console.error('[Import] PDF-Import fehlgeschlagen:', error)
        toast.error(PDF_IMPORT_FAILED)
      } finally {
        importingRef.current = false
        setIsImporting(false)
      }
    },
    [toast, nameOf, navigate]
  )

  // Eigene Sperre: das Kopieren vieler Bücher hält keinen PDF-Import auf
  const importingLiteratureRef = useRef(false)
  const [isImportingLiterature, setIsImportingLiterature] = useState(false)
  // Während eines Imports abgelegte Dateien: der laufende nimmt sie mit
  const literatureQueue = useRef<string[]>([])
  const importLiterature = useCallback(
    async (filePaths?: string[]) => {
      const queue = literatureQueue.current
      if (importingLiteratureRef.current) {
        queue.push(...(filePaths ?? []))
        return
      }
      importingLiteratureRef.current = true
      try {
        const chosen = filePaths ?? (await window.api.literature.showImportDialog())
        for (const path of chosen) queue.push(path)
        if (queue.length === 0) return
        setIsImportingLiterature(true)
        const startEntry = currentEntry.current
        const result: LiteratureImportResult = { imported: [], failed: [] }
        while (queue.length > 0) {
          const part = await window.api.literature.import(
            queue.splice(0, MAX_LITERATURE_IMPORT_FILES)
          )
          result.imported.push(...part.imported)
          result.failed.push(...part.failed)
        }
        // Die Gründe stehen als Liste auf der Übersicht (#278 AK 8)
        setImportFailures(result.failed)

        const newest = result.imported[result.imported.length - 1]
        if (newest) {
          requestReveal(
            'literature',
            result.imported.map((work) => work.id)
          )
        }
        if (currentEntry.current === startEntry && !isModalDialogOpen()) {
          navigate({ kind: 'literature' }, newest ? { targetAnchorId: newest.id } : undefined)
          return
        }
        if (newest) toast.success(literatureAddedNotice(result.imported.length))
        if (result.failed.length > 0) {
          toast.error(literatureFailedNotice(result.failed.length), { durationMs: 10_000 })
        }
      } catch (error) {
        console.error('[Fachliteratur] Hinzufügen fehlgeschlagen:', error)
        toast.error(LITERATURE_IMPORT_FAILED)
      } finally {
        // Nach einem Fehler nichts in den nächsten Import mitschleppen
        queue.length = 0
        importingLiteratureRef.current = false
        setIsImportingLiterature(false)
      }
    },
    [toast, navigate]
  )

  const creatingNote = useRef(false)
  const createNote = useCallback(
    async ({ dossierId }: { dossierId?: string } = {}) => {
      if (creatingNote.current) return
      creatingNote.current = true
      try {
        const note = await window.api.notes.create(dossierId ? { dossierId } : {})
        if (note) {
          requestReveal('entries', note.id)
          navigate({ kind: 'note', noteId: note.id })
        } else toast.error('Die Notiz konnte nicht angelegt werden.')
      } catch (error) {
        console.error('[Notiz] Anlegen fehlgeschlagen:', error)
        toast.error('Die Notiz konnte nicht angelegt werden.')
      } finally {
        creatingNote.current = false
      }
    },
    [navigate, toast]
  )

  const openNewDossier = useCallback(() => setNewDossierOpen(true), [])
  const closeNewDossier = useCallback(() => setNewDossierOpen(false), [])
  const dossierCreated = useCallback(
    (dossier: Dossier) => {
      setNewDossierOpen(false)
      requestReveal('dossiers', dossier.id)
      navigate({ kind: 'dossier', dossierId: dossier.id })
      toast.success('Patientendossier angelegt')
    },
    [navigate, toast]
  )

  const value = useMemo<WorkspaceActions>(
    () => ({
      startRecording,
      importPdfs,
      importLiterature,
      createNote,
      isImporting,
      isImportingLiterature,
      openNewDossier
    }),
    [
      startRecording,
      importPdfs,
      importLiterature,
      createNote,
      isImporting,
      isImportingLiterature,
      openNewDossier
    ]
  )

  return (
    <WorkspaceActionsContext.Provider value={value}>
      {children}
      {newDossierOpen && <NewDossierDialog onClose={closeNewDossier} onCreated={dossierCreated} />}
    </WorkspaceActionsContext.Provider>
  )
}
