import type {
  LiteratureFormat,
  LiteratureImportReasonCode,
  LiteratureMetadata,
  LiteratureTocEntry
} from '../../../shared/types/Literature'
import { LITERATURE_IMPORT_REASONS } from '../../../shared/literature-config'

/** Why a file cannot be read. The message is the reason shown to the user. */
export class LiteratureFileError extends Error {
  constructor(readonly code: LiteratureImportReasonCode) {
    super(LITERATURE_IMPORT_REASONS[code])
    this.name = 'LiteratureFileError'
  }
}

export type LiteratureStepCode = 'ocr-timeout' | 'ocr-failed' | 'ocr-output'

/** A single step failed. It carries a code only, never text or a path. */
export class LiteratureStepError extends Error {
  constructor(readonly code: LiteratureStepCode) {
    super(code)
    this.name = 'LiteratureStepError'
  }
}

/** Raw content of one part; the processor cleans the text. */
export type PartContent =
  /** Complete. */
  | { kind: 'text'; text: string }
  /** PDF page that needs recognition; `text` is what the text layer had. */
  | { kind: 'scan'; text: string }
  /** EPUB section with pictures only. */
  | { kind: 'image' }
  | { kind: 'blank' }

export interface OpenLiteratureFile {
  readonly partCount: number
  readPart(ord: number, signal: AbortSignal): Promise<PartContent>
  /** From the bookmarks of a PDF or the navigation of an EPUB; empty without one. */
  readToc(signal: AbortSignal): Promise<LiteratureTocEntry[]>
  /** Idempotent. */
  close(): void
}

export interface LiteratureReader {
  readonly format: LiteratureFormat
  /** Throws `LiteratureFileError`. */
  inspect(
    path: string,
    signal: AbortSignal
  ): Promise<{ metadata: LiteratureMetadata; partCount: number }>
  /** Throws `LiteratureFileError`. */
  open(path: string, signal: AbortSignal): Promise<OpenLiteratureFile>
}

/** Text recognition of one part of a stored file. */
export interface PartRecognizer {
  /** false = tool missing or blocked: recognition waits, works do not fail. */
  available(): Promise<boolean>
  recognize(
    path: string,
    ord: number,
    signal: AbortSignal
  ): Promise<{ text: string; blank: boolean }>
}
