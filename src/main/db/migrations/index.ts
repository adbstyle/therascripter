import initialSchema from './001-initial-schema.sql?raw'
import addDiarizationPath from './002-add-diarization-path.sql?raw'
import addReviewAt from './003-add-review-at.sql?raw'
import addTaskCancelledStatus from './004-add-task-cancelled-status.sql?raw'
import addAlignedTranscriptAndExtractedPaths from './005-add-aligned-transcript-and-extracted-paths.sql?raw'
import addWordCount from './006-add-word-count.sql?raw'
import addSummarization from './007-add-summarization.sql?raw'
import resetSummarizationParseErrors from './008-reset-summarization-parse-errors.sql?raw'
import addQualityFlag from './009-add-quality-flag.sql?raw'
import dropPipelineVersion from './010-drop-pipeline-version.sql?raw'
import pipelineInversion from './011-pipeline-inversion.sql?raw'
import statusReductionPlannedStepsRetry from './012-status-reduction-planned-steps-retry.sql?raw'
import pdfHasScannedPages from './013-pdf-has-scanned-pages.sql?raw'
import processedWithModels from './014-processed-with-models.sql?raw'
import addAnonymizationCount from './015-add-anonymization-count.sql?raw'
import taskAttempts from './016-task-attempts.sql?raw'
import sessionDeletingAt from './017-session-deleting-at.sql?raw'
import appMaintenance from './018-app-maintenance.sql?raw'
import placeholderSnapshots from './019-placeholder-snapshots.sql?raw'
import patientDossiers from './020-patient-dossiers.sql?raw'
import searchIndex from './021-search-index.sql?raw'
import dossierPeople from './022-dossier-people.sql?raw'
import dossierPublicId from './023-dossier-public-id.sql?raw'
import aiConnections from './024-ai-connections.sql?raw'
import aiNotes from './025-ai-notes.sql?raw'
import aiAccesses from './026-ai-accesses.sql?raw'
import notes from './027-notes.sql?raw'
import notePseudonymization from './028-note-pseudonymization.sql?raw'
import noteTitle from './029-note-title.sql?raw'
import noteProcessing from './030-note-processing.sql?raw'
import literature from './031_literature.sql?raw'
import literatureSearch from './032_literature-search.sql?raw'
import literaturePdfToc from './033_literature-pdf-toc.sql?raw'

// REGEL für Table-Rebuild-Migrationen (CREATE new → DROP old → RENAME):
// Der Migration-Runner läuft mit PRAGMA foreign_keys = ON. Ein
// `DROP TABLE sessions` feuert dann ON DELETE CASCADE auf task_queue und
// löscht ALLE Task-Zeilen — Migration 012 hat so die komplette Task-Historie
// der Bestandsnutzer beim Upgrade gewiped. Einfache ALTER TABLE ADD COLUMN
// sind nicht betroffen.
//
// ACHTUNG (geprüft mit Migration 020, SQLite 3.51): `PRAGMA defer_foreign_keys
// = ON` verhindert diese Cascade NICHT. Es verschiebt nur die PRÜFUNG von
// Fremdschlüsseln ans Transaktionsende; das implizite DELETE FROM eines
// DROP TABLE führt ON-DELETE-Aktionen (CASCADE, SET NULL) trotzdem sofort
// aus. Schützen würde nur `PRAGMA foreign_keys = OFF` — das ist innerhalb
// einer Transaktion wirkungslos, und der Runner (connection.ts) führt jede
// Migration in einer Transaktion aus. Vor einem Rebuild einer Tabelle, auf die
// andere per ON DELETE verweisen (sessions, dossiers), muss deshalb zuerst der
// Runner erweitert werden: foreign_keys vor der Transaktion aus, danach
// `PRAGMA foreign_key_check`, dann wieder an.
//
// Seit Migration 020 (Patientendossiers, Epic #192) hängen ausserdem
// session_dossiers (Zuordnungen zu Patientendossiers) und recent_items
// («Zuletzt geöffnet») per ON DELETE CASCADE an sessions: ein Rebuild von
// sessions mit eingeschalteten Fremdschlüsseln — auch mit defer_foreign_keys —
// löscht also auch ALLE Zuordnungen und «Zuletzt»-Einträge. Belegt durch den
// Migrationstest 020-patient-dossiers.test.ts.
//
// Seit Migration 022 (Personen im Patientendossier) gilt dasselbe für
// session_therapists (hängt an sessions), session_speakers (hängt über
// session_dossiers an sessions und dossiers) sowie dossier_people,
// person_role_numbers und dossier_role_counters (hängen an dossiers).
// Seit Migration 024 (KI-Verbindungen) hängt auch ai_connection_dossiers an
// dossiers: ein Rebuild löschte alle erteilten Rechte.
// Seit Migration 027 löschte ein Rebuild von sessions die Quellen der Notizen
// (Schwärzung), ein Rebuild von dossiers alle Zuordnungen der Notizen, und an
// sessions, dossiers und notes hängt recent_items.
// Seit Migration 026 löschte ein Rebuild von ai_connections alle
// Zugriffsprotokolle.

export interface Migration {
  version: number
  sql: string
}

export const migrations: Migration[] = [
  { version: 1, sql: initialSchema },
  { version: 2, sql: addDiarizationPath },
  { version: 3, sql: addReviewAt },
  { version: 4, sql: addTaskCancelledStatus },
  { version: 5, sql: addAlignedTranscriptAndExtractedPaths },
  { version: 6, sql: addWordCount },
  { version: 7, sql: addSummarization },
  { version: 8, sql: resetSummarizationParseErrors },
  { version: 9, sql: addQualityFlag },
  { version: 10, sql: dropPipelineVersion },
  { version: 11, sql: pipelineInversion },
  { version: 12, sql: statusReductionPlannedStepsRetry },
  { version: 13, sql: pdfHasScannedPages },
  { version: 14, sql: processedWithModels },
  { version: 15, sql: addAnonymizationCount },
  { version: 16, sql: taskAttempts },
  { version: 17, sql: sessionDeletingAt },
  { version: 18, sql: appMaintenance },
  { version: 19, sql: placeholderSnapshots },
  { version: 20, sql: patientDossiers },
  { version: 21, sql: searchIndex },
  { version: 22, sql: dossierPeople },
  { version: 23, sql: dossierPublicId },
  { version: 24, sql: aiConnections },
  { version: 25, sql: aiNotes },
  { version: 26, sql: aiAccesses },
  { version: 27, sql: notes },
  { version: 28, sql: notePseudonymization },
  { version: 29, sql: noteTitle },
  { version: 30, sql: noteProcessing },
  { version: 31, sql: literature },
  { version: 32, sql: literatureSearch },
  { version: 33, sql: literaturePdfToc }
]
