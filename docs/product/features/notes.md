# Notes

Story #265 (Epic #238). A note is plain text written by the user or by a connected AI application: a note or an analysis that belongs to a course of treatment. Notes are objects of their own, assigned to any number of patient dossiers (or none) and editable.

## What a note is

- Plain text, no formatting. It can have a title of its own (see «Title»); without one the first non-empty line is the heading.
- At most 20,000 characters for the user and for the AI application (`MAX_NOTE_CHARS`). Text that was longer only because hidden clear text was restored can be shortened, not extended.
- Not pseudonymized until the user asks for it (see «Pseudonymization»). Until then the text is shown as written in both views, clear names included.

## Title

The title is edited like that of a recording or document (`EditableSessionTitle`): click, Enter or leaving saves, Esc cancels, and quitting saves a title that still has the focus (`note:setTitle`, at most 1,000 characters).

- `notes.title` (migration 029) is NULL until the user sets one. Until then the field shows the first line, which follows the text; leaving it unchanged sets nothing. Clearing the title returns to the first line.
- Views work as for session titles: the Klartext view is read-only, and a token in the title shows its name only while the note's `entity_map` still matches `title_entity_snapshot`.
- With a title, timeline cards show the excerpt from the start of the text.
- Search finds the title by its words, not by meaning (a `note_chunks` row with `para_from` NULL).
- A title changes neither `rev`, `stand`, `unchecked`, `updated_at` nor pseudonymization.
- **The AI application never gets a title and cannot set one.**
- The copied file does not contain the title, as the session file does not.

## Pseudonymization

«Pseudonymisieren» runs the NER, regex and Sperrliste detection of the documents over one note (`NotePseudonymizationService`, a job in the task queue, never next to another ML step; it waits during a recording). The note stays editable meanwhile. «Erneut pseudonymisieren» covers text added later and may set a placeholder again that the user removed.

- `notes.text` stays the clear text. A note with placeholders also has `doc`, `entity_map` and `pseudo_text` (migration 028); only `NoteRepository.updateContent` writes them.
- Placeholders work as in a PDF document: chips, chip menu, selection toolbar, «Zur Sperrliste hinzufügen». With placeholders the note is read-only in the Klartext view; without it is editable in both.
- Literal tokens such as `[PERSON 3]` in the text reserve their number.
- An applied run records `notes.processed_at` and `notes.processed_with_models` (migration 030, same shape as for sessions). Both are shown in the app only, never given to an AI application, and go with the note.
- `notes.unchecked` = 1: the note holds text the user wrote that has not been pseudonymized. New notes of the user and all rows from before migration 028 start at 1; a change of the clear text by the user sets 1, placeholder-only changes keep the value. A run over the current text sets 0; notes created by an AI application are 0, and its changes keep the value.
- **The AI application gets a note only with `unchecked` = 0.** Otherwise it is answered like an unknown one. The page says so if the note has a patient dossier.

## In the app

| What | Where |
|------|-------|
| New note | «Neue Notiz» in «Einträge», in the header of a dossier page and in the sidebar |
| Lists | «Einträge» and the dossier timeline, by date. On the same day: sessions, notes, PDF documents (`shared/utils/mergeNotes.ts`) |
| Row and card | In «Einträge» a row: notebook-with-pen icon, heading, dossiers, «N Wörter · N Pseudonymisierungen» (counted in the main process as for sessions, a placeholder is one word), time. In the dossier timeline the entry card ([session-management.md](session-management.md#rows-and-cards)), which adds up to two lines of excerpt |
| Edit | Route `note` (`views/NotePage.tsx`): autosave, header shared with sessions and documents (below), Esc closes an overlaid «Übersicht» first, then goes back |
| Recently opened | The title; without one, pseudonymized view: «Notiz vom TT.MM.JJJJ» while unchecked, else the first line; Klartext view: the first line |
| Search | Hits in ⌘K and in the dossier search, see [search.md](search.md) «Notes» |

**Page header** (`components/review/ItemHeader.tsx`, see [review-editor.md](review-editor.md#editor-header)):

- Title: editable, see «Title»; without one the first line (`noteHeadingAndExcerpt`; «Leere Notiz» as placeholder).
- Buttons: «Pseudonymisieren» / «Erneut pseudonymisieren» (icon only, name and tooltip say which), copy split button (text at once; the menu «Kopieroptionen» adds copy as file, see [review-editor.md](review-editor.md#editor-header)), «Notiz löschen», «Übersicht ein-/ausblenden».
- Copy labels: «Klartext …» in the Klartext view; «Pseudonymisiert …» only if the note has placeholders, is not `unchecked` and is saved; otherwise «Text kopieren» / «Text als Datei kopieren».
- Row 2: creation date and time, dossiers. Row 3: AI hint, progress with «Abbrechen», result, «Seit der letzten Pseudonymisierung geändert.», save status on the right.
- The right panel has the tabs of a PDF document (`SidePanelTabs`): «Pseudonymisierungen» with the count ([list and stepping](review-editor.md#list-pseudonymisierungen)) and «Verarbeitung». It is the [side panel](patient-dossiers.md#side-panel-290) of all detail views; its open state is shared with them (`sidePanelOpen`, `hooks/useSidePanel.ts`).
- Text: centred column of at most 70 characters in 16px, like a transcript ([review-editor.md](review-editor.md#reading-column-and-speaker-bubbles)), without speaker bubbles; the alerts above it use the same column.
- «Verarbeitung» shows «Verarbeitet am» (last successful run of this note) and «Pseudonymisierung» with the NER model of that run; the other steps read «nicht erstellt». Without a recorded run it shows the same hint as a document without that data.

**Copy as file** (`note:exportMarkdownFile`, `buildNoteMarkdown`): «Notiz TT.MM.JJJJ HH.MM.md» with date, the dossiers' master data (same rule as for sessions) and the text in the chosen view. «Ansicht: pseudonymisiert» is written only where the label says «Pseudonymisiert». Same folder and lifetime as the session file ([review-editor.md](review-editor.md#markdown-file-export)); it is also removed when the note is deleted (with its dossier too), a pseudonymization run or an AI application changes it, or a dossier is unassigned from it. Saving the user's own edits keeps the file, as for sessions.

A note that was never written disappears when the page is left (`note:discardIfEmpty`); leftovers are removed at startup.

**Autosave and conflicts** (`stores/noteDrafts.ts`): 500 ms after the last input, on leaving and on flush. `rev` counts text changes. A change by an AI application is taken over if nothing is unsaved; otherwise the user chooses between «Meine Fassung behalten» and «Geänderte Fassung übernehmen». A flush (quit, or before an AI application accesses data) saves the user's visible text.

## Deleting

- **A note:** final. Its search sections and vectors go with it.
- **A session or PDF document:** its notes stay, and the delete dialog says so. The entry's names are no longer known for redaction afterwards.
- **A patient dossier:** notes assigned only to it are deleted like entries assigned only to it; the dialog counts them, and they are part of the preview fingerprint. Other notes stay.
- **An AI connection:** its notes stay.

The dossier export (Markdown file) contains no notes.

## AI applications

`notiz_ablegen`, `notizen_lesen` and `notiz_aendern`: a connected application can store, read **and change** notes, including notes the user wrote and has pseudonymized. Rights, redaction and residual risks: [security.md](../architecture/security.md) «Notes».

## Code map

`db/migrations/027-*.sql`, `028-*.sql`, `029-*.sql`, `030-*.sql` → `NoteRepository` → `NoteService` → `note-handlers.ts` (IPC, [ipc-api.md](../architecture/ipc-api.md)). Pseudonymization: `ml/detectEntities.ts`, `ml/note-pseudonymizer.ts`, `services/NotePseudonymizationService.ts`, `shared/utils/noteDocument.ts`. AI: `ai/noteRedaction.ts`, `ai/aiFieldRestore.ts` (`restoreChips`), `AiReadService.notes`, `AiWriteService.addNote`/`changeNote`. Search: `search/noteIndex.ts`, `noteSearch.ts`, `NoteVectorStore.ts`. UI: `components/note/`, `stores/noteDrafts.ts`.
