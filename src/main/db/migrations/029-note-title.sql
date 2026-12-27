-- Migration 029: eigener Titel für Notizen
-- Purpose: the user can name a note like a recording or document. Additive only.
--
-- title                 — NULL: none set, the first line serves as heading.
-- title_entity_snapshot — meaning of the tokens in the title (like sessions).

ALTER TABLE notes ADD COLUMN title TEXT;
ALTER TABLE notes ADD COLUMN title_entity_snapshot TEXT;
