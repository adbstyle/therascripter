-- Migration 032: search in the Fachliteratur (Epic #193, #282)
-- Purpose: its own index tables, apart from search_chunks and search_fts, so
-- that the search over all contents never contains literature. Without FTS5:
-- removing a work is one cascade and leaves no index of its words behind.
--
-- literature_index      — one row per work and published generation. It is
--                         current while `gen` equals `text_gen` of the work.
--                         AUTOINCREMENT: an id is never used again, so a late
--                         vector of a replaced text finds no row.
-- literature_index_text — sections (parts and offsets), their byte offsets and
--                         the normalised text of all sections. A table of its
--                         own, so that state queries never read these blobs.
-- literature_vectors    — one vector per section; NULL after repeated failures.

CREATE TABLE literature_index (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id             TEXT NOT NULL UNIQUE REFERENCES literature_works(id) ON DELETE CASCADE,
    gen                 INTEGER NOT NULL,
    section_count       INTEGER NOT NULL,
    vec_model           TEXT,
    vec_done            INTEGER NOT NULL DEFAULT 0 CHECK (vec_done IN (0, 1)),
    vec_attempts        INTEGER NOT NULL DEFAULT 0,
    vec_next_attempt_at TEXT
);

CREATE TABLE literature_index_text (
    index_id INTEGER PRIMARY KEY REFERENCES literature_index(id) ON DELETE CASCADE,
    sections TEXT NOT NULL,
    offsets  BLOB NOT NULL,
    norm     BLOB NOT NULL
);

CREATE TABLE literature_vectors (
    index_id INTEGER NOT NULL REFERENCES literature_index(id) ON DELETE CASCADE,
    ord      INTEGER NOT NULL,
    vec      BLOB,
    PRIMARY KEY (index_id, ord)
) WITHOUT ROWID;
