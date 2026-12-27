import { readFile } from 'fs/promises'
import type Database from 'better-sqlite3'
import { LiteratureLinkRepository } from '../db/repositories/LiteratureLinkRepository'
import { NoteRepository } from '../db/repositories/NoteRepository'
import { SessionDossierRepository } from '../db/repositories/SessionDossierRepository'
import { SessionRepository } from '../db/repositories/SessionRepository'
import { walCheckpointTruncate } from '../db/maintenance'
import { notifyDossiersChanged, notifyExportOutdated, notifySessionsChanged } from './ChangeEvents'
import { SessionSpeakerService } from './SessionSpeakerService'
import type { ExportSources } from './MarkdownExport'
import type { DossierMarkdownEntry } from '../../shared/utils/dossierMarkdown'
import type { LiteratureRef } from '../../shared/types/Literature'
import type { ViewMode } from '../../shared/types/ViewMode'
import type {
  DossierAssignmentResult,
  DossierRef,
  SessionListItem,
  TimelineEntry
} from '../../shared/types/Dossier'

/**
 * Sitzungen und PDF-Dokumente Patientendossiers zuordnen und den Verlauf
 * eines Dossiers lesen (#205).
 *
 * Eigene Klasse statt Erweiterung von DossierService: Stammdaten und Löschen
 * bleiben dort, die Zuordnung hier. Zuordnen und Lösen prüfen den Zustand der
 * Sitzung bewusst nicht (AK 3: auch während Aufnahme, Verarbeitung und nach
 * einem Fehler) und fassen weder Text noch Pseudonymisierung, Titel oder
 * Zusammenfassung an (PC 2). Ergebnisse sind typisierte Unions — Electron
 * verstümmelt Fehlermeldungen bei `invoke`.
 */
export class SessionDossierService {
  private assignments: SessionDossierRepository
  private sessions: SessionRepository
  private literature: LiteratureLinkRepository

  constructor(private db: Database.Database) {
    this.assignments = new SessionDossierRepository(db)
    this.sessions = new SessionRepository(db)
    this.literature = new LiteratureLinkRepository(db)
  }

  /**
   * Sitzungsliste mit Dossier-Plaketten (#205 AK 5) und verknüpfter
   * Fachliteratur (#279): die Listen-Projektion plus je EINE Abfrage für alle
   * Zuordnungen und alle Werke, zusammengeführt in JS.
   */
  listSessions(): SessionListItem[] {
    return this.withRefs(this.sessions.findAll())
  }

  listForSession(sessionId: string): DossierRef[] {
    if (!this.assignments.sessionExists(sessionId)) return []
    return this.assignments.listForSession(sessionId)
  }

  /** Verlauf (#205 AK 6–9); leer, wenn es das Dossier nicht gibt. */
  timeline(dossierId: string): TimelineEntry[] {
    return this.withRefs(this.assignments.timeline(dossierId))
  }

  /**
   * Alle Einträge mit fertigem Transkript für die Markdown-Datei (#247),
   * älteste zuerst — die Umkehrung des Verlaufs. Zusammenfassung in der
   * gewählten Ansicht (im Klartext die beim Schreiben berechnete Spalte, wie
   * in den Listen), Sprechernamen aus Sicht dieses Dossiers. Ist ein
   * Transkript nicht lesbar, scheitert der ganze Aufruf: eine Datei, in der still
   * ein Eintrag fehlt, wäre schlimmer. Ebenso, wenn währenddessen eine Sitzung
   * gelöscht oder vom Dossier gelöst wird.
   */
  async markdownEntries(
    dossierId: string,
    viewMode: ViewMode
  ): Promise<{ sessionIds: string[]; entries: DossierMarkdownEntry[] }> {
    const plain = viewMode === 'plain'
    const finished = this.assignments
      .timeline(dossierId)
      .filter((entry) => entry.status === 'review')
      .reverse()
    const sessionIds = finished.map((entry) => entry.id)
    const transcripts = await Promise.all(
      finished.map(async (entry) => {
        if (!entry.anonymizedPath) throw new Error(`Session ${entry.id} has no anonymized document`)
        return JSON.parse(await readFile(entry.anonymizedPath, 'utf-8'))
      })
    )
    // Eine inzwischen gelöste Sitzung bekäme sonst Namen aus einem anderen Dossier
    const assigned = new Set(this.assignments.timeline(dossierId).map((entry) => entry.id))
    if (!sessionIds.every((id) => assigned.has(id))) {
      throw new Error('Während des Exports gelöscht oder geändert')
    }
    // Erst nach dem Lesen: eine inzwischen korrigierte Rolle darf nicht in die Datei
    const speakerNames = new SessionSpeakerService(this.db).names(sessionIds, dossierId)
    const entries = finished.map((entry, index) => ({
      sessionType: entry.type,
      day: entry.sortDay,
      summary: (plain ? entry.summaryPlain : entry.summary) ?? null,
      transcript: transcripts[index],
      speakerNames: speakerNames[entry.id]
    }))
    return { sessionIds, entries }
  }

  /** Gibt es alles, woraus eine Markdown-Datei besteht, noch? */
  exportSourcesExist({ sessionIds, dossierIds }: ExportSources): boolean {
    return (
      sessionIds.every((id) => this.assignments.sessionExists(id)) &&
      dossierIds.every((id) => this.assignments.dossierExists(id))
    )
  }

  /**
   * Ordnet eine Sitzung einem Dossier zu (AK 1/3). Eine bestehende Zuordnung
   * gilt als Erfolg. Gibt es Sitzung oder Dossier nicht (mehr), bleibt alles
   * unverändert (PC 3) und das Ergebnis ist `not-found`.
   */
  assign(sessionId: string, dossierId: string): DossierAssignmentResult {
    const changed = this.db.transaction((): boolean | null => {
      if (!this.assignments.sessionExists(sessionId)) return null
      if (!this.assignments.dossierExists(dossierId)) return null
      return this.assignments.assign(sessionId, dossierId, new Date().toISOString())
    })()
    if (changed === null) return { ok: false, reason: 'not-found' }
    if (changed) this.notify()
    return { ok: true }
  }

  /**
   * Löst eine Zuordnung (AK 2/3). Die Sitzung bleibt mit allen Inhalten
   * erhalten (PC 1). Die Zeile verschwindet sofort aus den Dateien (PC 5):
   * `secure_delete` überschreibt sie in der Datenbankdatei, der Checkpoint
   * danach leert den WAL. Eine nicht bestehende Zuordnung gilt als gelöst,
   * solange es Sitzung und Dossier gibt.
   */
  unassign(sessionId: string, dossierId: string): DossierAssignmentResult {
    const removed = this.db.transaction(() => {
      // Notizen des Dossiers schwärzen weiter mit diesem Eintrag (#265)
      new NoteRepository(this.db).keepSessionAsSource(sessionId, dossierId)
      return this.assignments.unassign(sessionId, dossierId)
    })()
    if (removed) {
      try {
        if (!walCheckpointTruncate(this.db)) {
          console.error(
            '[SessionDossierService] WAL-Checkpoint nach dem Lösen blockiert — wird beim nächsten Löschen bzw. Start nachgeholt'
          )
        }
      } catch (error) {
        console.error(
          '[SessionDossierService] WAL-Checkpoint nach dem Lösen fehlgeschlagen:',
          error
        )
      }
      notifyExportOutdated('sessionIds', [sessionId])
      notifyExportOutdated('dossierIds', [dossierId])
      this.notify()
      return { ok: true }
    }
    if (!this.assignments.sessionExists(sessionId) || !this.assignments.dossierExists(dossierId)) {
      return { ok: false, reason: 'not-found' }
    }
    return { ok: true }
  }

  private withRefs<T extends { id: string }>(
    entries: T[]
  ): (T & { dossiers: DossierRef[]; literature: LiteratureRef[] })[] {
    const ids = entries.map((entry) => entry.id)
    const dossiers = this.assignments.listForSessions(ids)
    const literature = this.literature.refsForSessions(ids)
    return entries.map((entry) => ({
      ...entry,
      dossiers: dossiers.get(entry.id) ?? [],
      literature: literature.get(entry.id) ?? []
    }))
  }

  /** Plaketten der Sitzungsliste und Anzahl/Verlauf der Dossiers ändern sich beide. */
  private notify(): void {
    notifySessionsChanged()
    notifyDossiersChanged()
  }
}
