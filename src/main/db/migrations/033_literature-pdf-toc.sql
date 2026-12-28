-- Migration 033: table of contents of PDF works from their bookmarks (#303)
-- `toc_attempts_left` > 0: the bookmarks of the stored file are still to be
-- read. Works built from now on start with 0, they read them while building.
ALTER TABLE literature_works ADD COLUMN toc_attempts_left INTEGER NOT NULL DEFAULT 0;
UPDATE literature_works SET toc_attempts_left = 2 WHERE format = 'pdf';
