import type { EntityMap, PlaceholderSnapshot } from './EntityMap'
import type { TaskType } from './Task'
import type { ProcessedModelsSnapshot } from './Provenance'

export type SessionType = 'audio' | 'pdf'

export type SessionStatus = 'recording' | 'queued' | 'processing' | 'review' | 'error'

export interface Session {
  id: string
  title: string
  type: SessionType
  status: SessionStatus
  audioPath: string | null
  transcriptPath: string | null
  anonymizedPath: string | null
  diarizationPath: string | null
  alignedTranscriptPath: string | null
  pdfPath: string | null
  extractedPath: string | null
  entityMap: EntityMap | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
  reviewAt: string | null
  wordCount: number | null
  /**
   * Total number of placeholder chips in the anonymized TipTap document
   * (counts occurrences, not distinct identities). NULL for sessions that
   * never reached 'review' or for legacy rows before the backfill ran.
   */
  anonymizationCount: number | null
  summary: string | null
  summaryModelId: string | null
  summarizedAt: string | null
  plannedSteps: TaskType[] | null
  retryCount: number
  /**
   * Issue #80 Phase G — set by the PDF importer's heuristic (extract first 3
   * pages of text; <50 chars total → likely scanned, needs OCR). NULL for
   * audio sessions and legacy PDF rows.
   */
  pdfHasScannedPages: boolean | null
  /**
   * Issue #84 Story I — captured-at-source snapshot of the active models per
   * pipeline group, written by TaskQueueService when the pipeline starts.
   * NULL for legacy rows that reached 'review' before this column existed.
   */
  processedWithModels: ProcessedModelsSnapshot | null
  /**
   * Issue #203 — meaning of the placeholder tokens in `title` / `summary` at
   * the time they were written (token → original). NULL: nothing recorded.
   */
  titleEntitySnapshot?: PlaceholderSnapshot | null
  summaryEntitySnapshot?: PlaceholderSnapshot | null
  /**
   * Issue #203 — `title` / `summary` for the Klartext view, resolved in the
   * main process (the session list never loads the EntityMap). Tokens whose
   * meaning changed since the text was written stay as they are.
   */
  titlePlain?: string
  summaryPlain?: string | null
  /**
   * Epic #192 (#205) — date a PDF document was written (ISO day, Migration
   * 020). NULL: not set — the import date counts. Always NULL for recordings.
   */
  documentDate?: string | null
}

export interface CreateSessionInput {
  title: string
  type: SessionType
  status?: SessionStatus
  audioPath?: string
  pdfPath?: string
}

export interface UpdateSessionInput {
  title?: string
  /** Mit `title`: gilt als ersetzt, auch wenn er dem bisherigen gleicht (#263). */
  titleReplaced?: boolean
  status?: SessionStatus
  audioPath?: string | null
  transcriptPath?: string | null
  anonymizedPath?: string | null
  diarizationPath?: string | null
  alignedTranscriptPath?: string | null
  pdfPath?: string | null
  extractedPath?: string | null
  entityMap?: EntityMap | null
  errorMessage?: string | null
  reviewAt?: string | null
  wordCount?: number | null
  anonymizationCount?: number | null
  summary?: string | null
  summaryModelId?: string | null
  summarizedAt?: string | null
  plannedSteps?: TaskType[] | null
  retryCount?: number
  pdfHasScannedPages?: boolean | null
  processedWithModels?: ProcessedModelsSnapshot | null
  titleEntitySnapshot?: PlaceholderSnapshot | null
  summaryEntitySnapshot?: PlaceholderSnapshot | null
}
