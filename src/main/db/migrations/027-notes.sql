-- Migration 027: Notizen (Issue #265)
-- Purpose: notes become objects of their own, written by the user or by a
-- connected AI application, assigned to patient dossiers and editable.
-- Carries the data of migration 025 over and drops its tables and triggers.
-- sessions and dossiers are not rebuilt.
--
-- notes         — plain text, the first line serves as heading. `rev` counts
--                 text changes (optimistic lock between user and AI). No length
--                 CHECK: restored clear text may exceed the limit of the app.
-- note_dossiers — assignment to patient dossiers.
-- note_former_dossiers — dossiers a note was removed from; their names and birth
--                 date still redact it, as long as the dossier exists.
-- note_sources  — entries a note belongs to for redaction. origin = 1: the note
--                 was made from this entry; origin = 0: kept only so that the
--                 entry still redacts after an assignment was removed.
--                 Deleting an entry or a dossier never deletes the note here;
--                 DossierService deletes notes assigned to that dossier alone.
-- note_chunks   — search sections of a note (filled by the search).
-- recent_items  — «Zuletzt geöffnet» now also holds notes. Nothing references
--                 this table, so the rebuild is safe.

DROP TRIGGER sessions_deleting_ai_notes;
DROP TRIGGER ai_note_links_ad;

CREATE TABLE notes (
    id                  TEXT PRIMARY KEY,
    text                TEXT NOT NULL,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL,
    rev                 INTEGER NOT NULL DEFAULT 1,
    indexed_rev         INTEGER NOT NULL DEFAULT 0,
    vec_attempts        INTEGER NOT NULL DEFAULT 0,
    vec_next_attempt_at TEXT
);

CREATE TABLE note_dossiers (
    note_id     TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    dossier_id  TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    assigned_at TEXT NOT NULL,
    PRIMARY KEY (note_id, dossier_id)
) WITHOUT ROWID;
CREATE INDEX idx_note_dossiers_dossier ON note_dossiers(dossier_id);

CREATE TABLE note_former_dossiers (
    note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    dossier_id TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, dossier_id)
) WITHOUT ROWID;
CREATE INDEX idx_note_former_dossiers_dossier ON note_former_dossiers(dossier_id);

CREATE TABLE note_sources (
    note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    origin     INTEGER NOT NULL CHECK (origin IN (0, 1)),
    PRIMARY KEY (note_id, session_id)
) WITHOUT ROWID;
CREATE INDEX idx_note_sources_session ON note_sources(session_id);

CREATE TABLE note_chunks (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id   TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    ord       INTEGER NOT NULL,
    para_from INTEGER,
    para_to   INTEGER,
    units     TEXT NOT NULL,
    text      TEXT NOT NULL,
    norm      TEXT NOT NULL,
    vec       BLOB,
    vec_scale REAL,
    model_id  TEXT
);
CREATE INDEX idx_note_chunks_note ON note_chunks(note_id);

INSERT INTO notes (id, text, created_at, updated_at)
    SELECT id, text, created_at, created_at FROM ai_notes;

INSERT INTO note_dossiers (note_id, dossier_id, assigned_at)
    SELECT l.note_id, l.dossier_id, n.created_at
    FROM ai_note_links l JOIN ai_notes n ON n.id = l.note_id
    WHERE l.dossier_id IS NOT NULL;

INSERT INTO note_sources (note_id, session_id, origin)
    SELECT note_id, session_id, 1 FROM ai_note_links WHERE session_id IS NOT NULL;

-- A note linked to entries only gets all dossiers of those entries.
INSERT INTO note_dossiers (note_id, dossier_id, assigned_at)
    SELECT DISTINCT l.note_id, sd.dossier_id, n.created_at
    FROM ai_note_links l
    JOIN ai_notes n ON n.id = l.note_id
    JOIN session_dossiers sd ON sd.session_id = l.session_id
    WHERE NOT EXISTS (SELECT 1 FROM ai_note_links d
                      WHERE d.note_id = l.note_id AND d.dossier_id IS NOT NULL);

DROP TABLE ai_note_links;
DROP TABLE ai_notes;

CREATE TABLE recent_items_new (
    id         INTEGER PRIMARY KEY,
    dossier_id TEXT REFERENCES dossiers(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    note_id    TEXT REFERENCES notes(id) ON DELETE CASCADE,
    opened_at  TEXT NOT NULL,
    CHECK ((dossier_id IS NOT NULL) + (session_id IS NOT NULL) + (note_id IS NOT NULL) = 1)
);
INSERT INTO recent_items_new (id, dossier_id, session_id, opened_at)
    SELECT id, dossier_id, session_id, opened_at FROM recent_items;
DROP TABLE recent_items;
ALTER TABLE recent_items_new RENAME TO recent_items;
CREATE UNIQUE INDEX idx_recent_items_dossier ON recent_items(dossier_id) WHERE dossier_id IS NOT NULL;
CREATE UNIQUE INDEX idx_recent_items_session ON recent_items(session_id) WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX idx_recent_items_note ON recent_items(note_id) WHERE note_id IS NOT NULL;
CREATE INDEX idx_recent_items_opened ON recent_items(opened_at DESC, id DESC);
