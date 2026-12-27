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
  const { isRecording, startRecording: start } = useRecordingState()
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

  const creatingNote = useRef(false)
  const createNote = useCallback(
    async ({ dossierId }: { dossierId?: string } = {}) => {
      if (creatingNote.current) return
      creatingNote.current = true
      try {
        const note = await window.api.notes.create(dossierId ? { dossierId } : {})
        if (note) navigate({ kind: 'note', noteId: note.id })
        else toast.error('Die Notiz konnte nicht angelegt werden.')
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
      navigate({ kind: 'dossier', dossierId: dossier.id })
      toast.success('Patientendossier angelegt')
    },
    [navigate, toast]
  )

  const value = useMemo<WorkspaceActions>(
    () => ({ startRecording, importPdfs, createNote, isImporting, openNewDossier }),
    [startRecording, importPdfs, createNote, isImporting, openNewDossier]
  )

  return (
    <WorkspaceActionsContext.Provider value={value}>
      {children}
      {newDossierOpen && <NewDossierDialog onClose={closeNewDossier} onCreated={dossierCreated} />}
    </WorkspaceActionsContext.Provider>
  )
}
