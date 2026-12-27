-- Migration 028: Pseudonymisierung von Notizen (Issue #265)
-- Purpose: the user can pseudonymize a note by hand; chips and their originals
-- sit beside the clear text in the same row. Additive only.
--
-- doc         — TipTap document with placeholder chips; NULL: no chips.
-- entity_map  — same shape as sessions.entity_map, only entities with a chip.
-- pseudo_text — the text with tokens instead of chips; NULL: no chips.
-- unchecked   — 1: holds text written by the user that has not been
--               pseudonymized yet. Existing rows count as unchecked.

ALTER TABLE notes ADD COLUMN doc TEXT;
ALTER TABLE notes ADD COLUMN entity_map TEXT;
ALTER TABLE notes ADD COLUMN pseudo_text TEXT;
ALTER TABLE notes ADD COLUMN unchecked INTEGER NOT NULL DEFAULT 1 CHECK (unchecked IN (0, 1));
