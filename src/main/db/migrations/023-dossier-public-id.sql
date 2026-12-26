-- Migration 023: Dossier-ID (#260 PC 3/4).
--
-- dossiers.public_id  — random, immutable ID («K7QF-2M9X»). SQL never creates
--                       one: DossierRepository.issuePublicId does, for new
--                       dossiers on creation and for existing ones at startup
--                       (runStartupMaintenance), so there is one generator.
-- issued_dossier_ids  — every ID ever handed out, without reference to a
--                       dossier: it stays after deletion, so no ID is reused.
--
-- The ID the user assigned before moves into the note, below the unchanged
-- text. Recent search queries containing it go: deleting a dossier forgets the
-- queries with its names and ID (#209 PC 4), and after this it no longer knows
-- the old one. external_id/external_id_norm stay as empty columns: the table CHECK
-- names them, and an older app version on this database still reads them.
-- The note limit grows without a table rebuild — DROP TABLE dossiers would
-- cascade to all assignments (see the rule in migrations/index.ts).

ALTER TABLE dossiers ADD COLUMN public_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX idx_dossiers_public_id ON dossiers(public_id) WHERE public_id <> '';

CREATE TABLE issued_dossier_ids (
    public_id TEXT PRIMARY KEY
) WITHOUT ROWID;

ALTER TABLE dossiers RENAME COLUMN note TO note_old;
ALTER TABLE dossiers ADD COLUMN note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 20100);
UPDATE dossiers SET note = CASE
    WHEN external_id IS NULL THEN note_old
    WHEN note_old = '' THEN 'Bisherige Dossier-ID: ' || external_id
    ELSE note_old || char(10) || char(10) || 'Bisherige Dossier-ID: ' || external_id
END;
DELETE FROM search_recent_queries WHERE EXISTS (
    SELECT 1 FROM dossiers
    WHERE external_id_norm <> '' AND instr(search_recent_queries.query_norm, external_id_norm) > 0
);
UPDATE dossiers SET external_id = NULL, external_id_norm = NULL WHERE external_id IS NOT NULL;
ALTER TABLE dossiers DROP COLUMN note_old;
