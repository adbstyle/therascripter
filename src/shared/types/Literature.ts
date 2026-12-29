import type { DossierRef } from './Dossier'
import type { SessionStatus, SessionType } from './Session'

/**
 * Fachliteratur (Epic #193). A «work» is one stored article or book, a «part»
 * one PDF page or one EPUB section, a «generation» one complete text of a work.
 * The text of a work is stored as published, without pseudonymisation.
 */

export type LiteratureFormat = 'pdf' | 'epub'

/** `auto`: text layer first, text recognition where it is missing. `ocr`: recognise all pages again. */
export type LiteratureBuildMode = 'auto' | 'ocr'

export type LiteraturePartMethod = 'text' | 'ocr'

/** `empty`: no usable text. `blank`: the recogniser confirms an empty page. */
export type LiteraturePartState = 'pending' | 'done' | 'empty' | 'blank' | 'failed'

/** Why building the text of a work failed as a whole. */
export type LiteratureBuildError = 'file-missing' | 'damaged' | 'crashed' | 'no-text'

/** Why a file was not imported; texts in `literature-config.ts`. */
export type LiteratureImportReasonCode =
  | 'password'
  | 'damaged'
  | 'wrong-format'
  | 'epub-folder'
  | 'drm'
  | 'empty'
  | 'no-pages'
  | 'not-found'
  | 'not-readable'
  | 'too-large'
  | 'no-space'
  | 'copy-failed'

export type LiteratureReadability = 'full' | 'partial' | 'none'

/** `pending`: not yet fully in the search. `none`: no text to search. */
export type LiteratureSearchState = 'ready' | 'pending' | 'none'

export interface LiteratureRef {
  id: string
  title: string
  author: string
  year: number | null
}

export interface LiteratureMetadata {
  title: string | null
  author: string | null
  year: number | null
}

export interface LiteratureTocEntry {
  /** 1–9. */
  level: number
  title: string
  /** `ord` of the part the entry points to. */
  part: number
  /** Paragraph inside that part, 0-based. */
  para: number
}

/** `done` and `total` count parts; both 0 before the first step. */
export type LiteratureProcessing =
  | { state: 'ready' }
  | {
      state: 'waiting'
      waitingFor: 'recording' | 'processing' | 'queue' | 'tool'
      done: number
      total: number
    }
  | { state: 'running'; phase: LiteraturePartMethod; done: number; total: number }
  | { state: 'failed'; reason: LiteratureBuildError }

/** Sitzung or PDF-Dokument a work is linked to. */
export interface LiteratureLinkedEntry {
  id: string
  type: SessionType
  status: SessionStatus
  title: string
  titlePlain?: string
  sortDay: string
}

export interface LiteratureListItem extends LiteratureRef {
  format: LiteratureFormat
  createdAt: string
  processing: LiteratureProcessing
  /** null while there is no published text and a build is pending. */
  readability: LiteratureReadability | null
  search: LiteratureSearchState
  /** Published generation; 0 = no text yet. */
  textGen: number
  partCount: number
  textlessCount: number
  failedCount: number
  wordCount: number
  /** The published text has a table of contents; it may follow later (#303). */
  hasToc: boolean
  dossiers: DossierRef[]
  entries: LiteratureLinkedEntry[]
  /** All dossiers the work belongs to, directly or through an entry. Only for the app. */
  dossierIds: string[]
}

/** Work as shown on the page of a dossier. */
export interface DossierLiteratureItem extends LiteratureListItem {
  /** Linked to the dossier itself. */
  direct: boolean
  /** Entries of this dossier the work is linked to. */
  via: LiteratureLinkedEntry[]
}

export interface LiteratureTextPart {
  ord: number
  text: string
  /** Part without usable text (textless or failed). */
  missing: boolean
}

export interface LiteratureText {
  /** 0 = no text. */
  gen: number
  parts: LiteratureTextPart[]
  toc: LiteratureTocEntry[]
}

/** Position in a work. Offsets are UTF-16, inside the part's text, valid for this gen only. */
export interface LiteraturePassage {
  gen: number
  part: number
  start: number
  end: number
}

/** Where the reader opens a search hit. */
export interface LiteratureFocus {
  passage: LiteraturePassage
  /** Exact words, offsets in the same part; empty for a hit by meaning. */
  marks: { start: number; end: number }[]
  /** Finds the place again after a new generation. */
  snippet: string
}

export interface LiteratureImportResult {
  imported: { id: string; title: string }[]
  /** `reason` is German and ready to show. */
  failed: { fileName: string; reason: string }[]
}

export interface LiteratureProgress {
  workId: string
  phase: LiteraturePartMethod
  done: number
  total: number
}

export interface LiteratureLinkTarget {
  kind: 'dossier' | 'session'
  id: string
}

export interface LiteratureMetaPatch {
  title?: string
  author?: string
  year?: number | null
}
