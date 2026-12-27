import type {
  DossierLiteratureItem,
  LiteratureImportResult,
  LiteratureLinkTarget,
  LiteratureListItem,
  LiteratureMetaPatch,
  LiteratureProgress,
  LiteratureText
} from '../Literature'

export type LiteratureActionResult = { ok: true } | { ok: false; reason: 'not-found' }

export type LiteratureRestartResult = { ok: true } | { ok: false; reason: 'not-found' | 'not-pdf' }

export type LiteratureUpdateResult =
  | { ok: true; item: LiteratureListItem }
  | { ok: false; reason: 'not-found' }

export type LiteratureOpenResult =
  | { ok: true }
  | { ok: false; reason: 'not-found' | 'file-missing' | 'no-app' }

/** Payload of the event `literature:changed`. */
export interface LiteratureChangedData {
  /** Ids of removed works (empty otherwise). */
  deletedIds: string[]
}

/** Fachliteratur (#278). No answer contains a path. */
export interface LiteratureApi {
  /** Newest first. */
  list(): Promise<LiteratureListItem[]>
  get(workId: string): Promise<LiteratureListItem | null>
  /** The published text; `gen` 0 = none yet. */
  text(workId: string): Promise<LiteratureText | null>
  showImportDialog(): Promise<string[]>
  import(filePaths: string[]): Promise<LiteratureImportResult>
  update(workId: string, patch: LiteratureMetaPatch): Promise<LiteratureUpdateResult>
  openOriginal(workId: string): Promise<LiteratureOpenResult>
  delete(workId: string): Promise<LiteratureActionResult>
  /** Builds again what failed. */
  retry(workId: string): Promise<LiteratureActionResult>
  /** Recognises the text of all pages of a PDF again. */
  restartOcr(workId: string): Promise<LiteratureRestartResult>
  /** Idempotent. */
  link(workId: string, target: LiteratureLinkTarget): Promise<LiteratureActionResult>
  unlink(workId: string, target: LiteratureLinkTarget): Promise<LiteratureActionResult>
  /** Works of the dossier, linked directly or through its entries. */
  listForDossier(dossierId: string): Promise<DossierLiteratureItem[]>
  listForSession(sessionId: string): Promise<LiteratureListItem[]>
  onChanged(callback: (data: LiteratureChangedData) => void): () => void
  onProgress(callback: (progress: LiteratureProgress) => void): () => void
}
