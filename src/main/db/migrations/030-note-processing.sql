-- Migration 030: «Verarbeitung» of a note
-- Purpose: show in the app which model pseudonymized a note. Additive only.
--
-- processed_at          — last successful pseudonymization run; NULL: none.
-- processed_with_models — same JSON shape as sessions.processed_with_models.

ALTER TABLE notes ADD COLUMN processed_at TEXT;
ALTER TABLE notes ADD COLUMN processed_with_models TEXT;
