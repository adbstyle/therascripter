import type { LiteratureBuildError, LiteratureImportReasonCode } from './types/Literature'

/** Limits and texts of Fachliteratur (Epic #193). */

export const LITERATURE_TITLE = 'Fachliteratur'

/** pdfjs holds the whole file in memory and parses it on the main thread. */
export const MAX_LITERATURE_FILE_BYTES = 500_000_000

/** PDFs above this size are refused if pdfjs would have to rebuild their cross-reference table. */
export const PDF_XREF_CHECK_BYTES = 50_000_000

/** Files per `literature:import` call. */
export const MAX_LITERATURE_IMPORT_FILES = 100

/** Title and author; the database checks the same length. */
export const MAX_LITERATURE_META_CHARS = 500

export const MIN_LITERATURE_YEAR = 1000
export const MAX_LITERATURE_YEAR = 2100

/** Attempts per part, and per opening of a file, before giving up. */
export const LITERATURE_MAX_ATTEMPTS = 2

/** Filter of the file dialog. */
export const LITERATURE_FORMATS = { name: 'PDF und EPUB', extensions: ['pdf', 'epub'] } as const

export const LITERATURE_IMPORT_REASONS: Record<LiteratureImportReasonCode, string> = {
  password: 'Die Datei ist passwortgeschützt.',
  damaged: 'Die Datei ist beschädigt oder unvollständig.',
  'wrong-format': 'Dieses Dateiformat wird nicht unterstützt. Bitte wählen Sie ein PDF oder EPUB.',
  'epub-folder': 'Das E-Book liegt als Ordner vor. Ablegen lassen sich nur EPUB-Dateien.',
  drm: 'Das E-Book ist kopiergeschützt (DRM) und lässt sich deshalb nicht ablegen.',
  empty: 'Die Datei ist leer.',
  'no-pages': 'Die Datei enthält keine Seiten.',
  'not-found': 'Die Datei wurde nicht gefunden.',
  'not-readable': 'TheraScript darf die Datei nicht lesen.',
  'too-large': 'Die Datei ist grösser als 500 MB.',
  'no-space': 'Auf Ihrem Mac ist zu wenig Speicherplatz frei.',
  'copy-failed': 'Die Datei konnte nicht kopiert werden.'
}

export const LITERATURE_BUILD_ERRORS: Record<LiteratureBuildError, string> = {
  'file-missing': 'Die Originaldatei fehlt.',
  damaged: 'Die Datei ist beschädigt oder unvollständig.',
  crashed: 'Die Datei liess sich wiederholt nicht öffnen.',
  'no-text': 'Es wurde kein Text erkannt.'
}
