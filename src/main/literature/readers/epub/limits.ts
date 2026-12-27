/**
 * Bounds for reading an EPUB, which is an untrusted file parsed in the main
 * process. Sizes are unpacked sizes.
 */

export const MAX_ARCHIVE_ENTRIES = 50_000
/** One document. */
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024
/** All documents of the reading order together, as stated by the archive. */
export const MAX_SPINE_BYTES = 128 * 1024 * 1024
/** Different documents of the reading order. */
export const MAX_SPINE_ITEMS = 5_000
/**
 * Extracted text of one book. Unpacked sizes allow far more, which the reader,
 * the search and publishing cannot handle. Large real books stay well below.
 */
export const MAX_TEXT_CHARS = 20_000_000
/** Paragraphs of one book; each is an element of the reader. */
export const MAX_BLOCKS = 200_000
/** Container and encryption description. */
export const MAX_META_BYTES = 4 * 1024 * 1024
export const MAX_TOC_ENTRIES = 5_000
/** Nested elements; the parser takes quadratic time on deeper nesting. */
export const MAX_DEPTH = 1_000
/**
 * End tags of a document times the nesting they stand in. The parser searches
 * all open elements for each end tag; real books stay far below this.
 */
export const MAX_END_TAG_WORK = 200_000_000
/** Documents above this length go to the parser in slices of this length. */
export const PARSER_SLICE_CHARS = 256 * 1024
