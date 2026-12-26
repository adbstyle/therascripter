-- Migration 025 (#261 PC 2): 0 = der Titel ist noch der beim Anlegen gesetzte,
-- bei PDFs also der Dateiname. 0 ist die sichere Seite: auch PDFs, die eine
-- ältere App-Version anlegt, gelten als «noch Dateiname».
ALTER TABLE sessions ADD COLUMN title_replaced INTEGER NOT NULL DEFAULT 0;
UPDATE sessions SET title_replaced = 1 WHERE type = 'pdf' AND summarized_at IS NOT NULL;
