-- Migration 025: KI-Notizen (Issue #265)
-- Purpose: notes and analyses a connected AI application stores, linked to
-- entries (sessions, PDF documents) and/or patient dossiers.
-- Only CREATE TABLE / INDEX / TRIGGER, no table rebuild.
--
-- ai_notes      — plain, untrusted text. No foreign key on ai_connections:
--                 notes outlive the connection that wrote them.
-- ai_note_links — one row per linked session or dossier.
--
-- The triggers are the only path that deletes a note together with a linked
-- session or dossier: the first removes the note when any of its links goes
-- (cascade from sessions or dossiers), the second as soon as a session is
-- marked for deletion. recursive_triggers is off; the cascade of the note
-- removes its remaining links without firing the link trigger again.

CREATE TABLE ai_notes (
    id         TEXT PRIMARY KEY,
    text       TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 10000),
    created_at TEXT NOT NULL
);

CREATE TABLE ai_note_links (
    id         INTEGER PRIMARY KEY,
    note_id    TEXT NOT NULL REFERENCES ai_notes(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
    dossier_id TEXT REFERENCES dossiers(id) ON DELETE CASCADE,
    CHECK ((session_id IS NULL) <> (dossier_id IS NULL)),
    UNIQUE (note_id, session_id),
    UNIQUE (note_id, dossier_id)
);
CREATE INDEX idx_ai_note_links_session ON ai_note_links(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX idx_ai_note_links_dossier ON ai_note_links(dossier_id) WHERE dossier_id IS NOT NULL;

CREATE TRIGGER ai_note_links_ad AFTER DELETE ON ai_note_links BEGIN
    DELETE FROM ai_notes WHERE id = OLD.note_id;
END;

CREATE TRIGGER sessions_deleting_ai_notes AFTER UPDATE OF deleting_at ON sessions
WHEN NEW.deleting_at IS NOT NULL BEGIN
    DELETE FROM ai_notes WHERE id IN
        (SELECT note_id FROM ai_note_links WHERE session_id = NEW.id);
END;
