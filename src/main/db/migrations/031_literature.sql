-- Migration 031: Fachliteratur (Epic #193)
-- Purpose: stored articles and books («works»), their extracted text and their
-- links to patient dossiers and entries. sessions, dossiers, notes and
-- ai_connections are not rebuilt.
--
-- literature_works    — one row per work. `text_gen` is the published text
--                       (0: none yet); every reader uses `gen = text_gen` only.
--                       `build_gen` is the text being built (NULL: nothing to
--                       do). The state is derived, there is no status column.
--                       `deleting_at` marks a work whose deletion is running.
-- literature_parts    — smallest processing step: one PDF page or one EPUB
--                       section, per generation.
-- literature_toc      — table of contents per generation.
-- literature_dossiers, literature_sessions — links.
-- literature_in_dossiers — the only definition of «belongs to the dossier»:
--                       linked directly or through an entry of the dossier.
-- recent_items        — «Zuletzt geöffnet» now also holds works. Nothing
--                       references this table, so the rebuild is safe.

CREATE TABLE literature_works (
    id              TEXT PRIMARY KEY,
    format          TEXT NOT NULL CHECK (format IN ('pdf', 'epub')),
    file_name       TEXT NOT NULL,
    title           TEXT NOT NULL CHECK (length(title) <= 500),
    author          TEXT NOT NULL DEFAULT '' CHECK (length(author) <= 500),
    year            INTEGER CHECK (year IS NULL OR year BETWEEN 1000 AND 2999),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    text_gen        INTEGER NOT NULL DEFAULT 0,
    part_count      INTEGER NOT NULL DEFAULT 0,
    textless_count  INTEGER NOT NULL DEFAULT 0,
    failed_count    INTEGER NOT NULL DEFAULT 0,
    word_count      INTEGER NOT NULL DEFAULT 0,
    build_gen       INTEGER CHECK (build_gen IS NULL OR build_gen > text_gen),
    build_mode      TEXT NOT NULL DEFAULT 'auto' CHECK (build_mode IN ('auto', 'ocr')),
    build_queued_at TEXT,
    build_attempts  INTEGER NOT NULL DEFAULT 0,
    build_error     TEXT,
    deleting_at     TEXT,
    CHECK ((build_gen IS NULL) = (build_queued_at IS NULL))
);
CREATE INDEX idx_literature_works_build ON literature_works(build_queued_at) WHERE build_gen IS NOT NULL;

CREATE TABLE literature_parts (
    id       INTEGER PRIMARY KEY,
    work_id  TEXT NOT NULL REFERENCES literature_works(id) ON DELETE CASCADE,
    gen      INTEGER NOT NULL,
    ord      INTEGER NOT NULL,
    method   TEXT NOT NULL CHECK (method IN ('text', 'ocr')),
    state    TEXT NOT NULL CHECK (state IN ('pending', 'done', 'empty', 'blank', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    text     TEXT NOT NULL DEFAULT '',
    UNIQUE (work_id, gen, ord)
);
CREATE INDEX idx_literature_parts_pending ON literature_parts(work_id, gen, method, ord) WHERE state = 'pending';

CREATE TABLE literature_toc (
    work_id TEXT NOT NULL REFERENCES literature_works(id) ON DELETE CASCADE,
    gen     INTEGER NOT NULL,
    ord     INTEGER NOT NULL,
    level   INTEGER NOT NULL CHECK (level BETWEEN 1 AND 9),
    title   TEXT NOT NULL,
    part    INTEGER NOT NULL,
    para    INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (work_id, gen, ord)
) WITHOUT ROWID;

CREATE TABLE literature_dossiers (
    work_id    TEXT NOT NULL REFERENCES literature_works(id) ON DELETE CASCADE,
    dossier_id TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    linked_at  TEXT NOT NULL,
    PRIMARY KEY (work_id, dossier_id)
) WITHOUT ROWID;
CREATE INDEX idx_literature_dossiers_dossier ON literature_dossiers(dossier_id, work_id);

CREATE TABLE literature_sessions (
    work_id    TEXT NOT NULL REFERENCES literature_works(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    linked_at  TEXT NOT NULL,
    PRIMARY KEY (work_id, session_id)
) WITHOUT ROWID;
CREATE INDEX idx_literature_sessions_session ON literature_sessions(session_id, work_id);

CREATE VIEW literature_in_dossiers AS
    SELECT l.dossier_id AS dossier_id, l.work_id AS work_id, NULL AS session_id
    FROM literature_dossiers l
    JOIN literature_works w ON w.id = l.work_id AND w.deleting_at IS NULL
    UNION ALL
    SELECT sd.dossier_id, l.work_id, l.session_id
    FROM session_dossiers sd
    JOIN sessions s ON s.id = sd.session_id AND s.deleting_at IS NULL
    JOIN literature_sessions l ON l.session_id = sd.session_id
    JOIN literature_works w ON w.id = l.work_id AND w.deleting_at IS NULL;

CREATE TABLE recent_items_new (
    id         INTEGER PRIMARY KEY,
    dossier_id TEXT REFERENCES dossiers(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    note_id    TEXT REFERENCES notes(id) ON DELETE CASCADE,
    work_id    TEXT REFERENCES literature_works(id) ON DELETE CASCADE,
    opened_at  TEXT NOT NULL,
    CHECK ((dossier_id IS NOT NULL) + (session_id IS NOT NULL) + (note_id IS NOT NULL) + (work_id IS NOT NULL) = 1)
);
INSERT INTO recent_items_new (id, dossier_id, session_id, note_id, opened_at)
    SELECT id, dossier_id, session_id, note_id, opened_at FROM recent_items;
DROP TABLE recent_items;
ALTER TABLE recent_items_new RENAME TO recent_items;
CREATE UNIQUE INDEX idx_recent_items_dossier ON recent_items(dossier_id) WHERE dossier_id IS NOT NULL;
CREATE UNIQUE INDEX idx_recent_items_session ON recent_items(session_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX idx_recent_items_note ON recent_items(note_id) WHERE note_id IS NOT NULL;
CREATE UNIQUE INDEX idx_recent_items_work ON recent_items(work_id) WHERE work_id IS NOT NULL;
CREATE INDEX idx_recent_items_opened ON recent_items(opened_at DESC, id DESC);
