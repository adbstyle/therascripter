-- Migration 024: KI-Verbindungen (Issue #260)
-- Purpose: which AI application may read or change which patient dossiers.
-- Only CREATE TABLE / CREATE INDEX, no table rebuild.
--
-- ai_connections          — at most one per AI application (client). name is
--                           chosen by the user and unique after
--                           normalizeDossierKey (name_norm, written only by
--                           AiConnectionService).
-- ai_connection_dossiers  — a row means «read», can_write adds «write».
--                           No row, no access. Deleting a connection or a
--                           dossier removes its rows.

CREATE TABLE ai_connections (
    id         TEXT PRIMARY KEY,
    client     TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    name_norm  TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE ai_connection_dossiers (
    connection_id TEXT NOT NULL REFERENCES ai_connections(id) ON DELETE CASCADE,
    dossier_id    TEXT NOT NULL REFERENCES dossiers(id) ON DELETE CASCADE,
    can_write     INTEGER NOT NULL CHECK (can_write IN (0, 1)),
    PRIMARY KEY (connection_id, dossier_id)
) WITHOUT ROWID;
CREATE INDEX idx_ai_connection_dossiers_dossier ON ai_connection_dossiers(dossier_id);
