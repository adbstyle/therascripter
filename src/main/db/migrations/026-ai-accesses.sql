-- Migration 026: access log of AI connections (Issue #266)
-- Purpose: what a connected AI application read and changed, per connection.
-- Only CREATE TABLE / INDEX, no table rebuild.
--
-- objects = {"entries":[session id],"dossiers":[public_id],"notes":[note id]},
-- empty lists are left out. Never any wording, title, name or tool argument.
--
-- Deliberately no foreign key on sessions, dossiers or ai_notes: a cascade
-- would erase the access. Rows go only with their connection, never by age or
-- number.

CREATE TABLE ai_accesses (
    id            INTEGER PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES ai_connections(id) ON DELETE CASCADE,
    at            TEXT NOT NULL,
    tool          TEXT NOT NULL CHECK (length(tool) BETWEEN 1 AND 64),
    changed       INTEGER NOT NULL CHECK (changed IN (0, 1)),
    objects       TEXT NOT NULL CHECK (json_valid(objects))
);
CREATE INDEX idx_ai_accesses_connection ON ai_accesses(connection_id, id);
