# Notes

Story #265 (Epic #238). A note is plain text written by the user or by a connected AI application: a note or an analysis that belongs to a course of treatment. Notes are objects of their own, assigned to any number of patient dossiers (or none) and editable.

## What a note is

- Plain text, no formatting, no title of its own. The first non-empty line is the heading.
- At most 20,000 characters for the user and for the AI application (`MAX_NOTE_CHARS`). Text that was longer only because hidden clear text was restored can be shortened, not extended.
- Not pseudonymized. The text is shown as written; placeholders stay placeholders, also in the Klartext view. Clear names the user typed are therefore visible in the pseudonymized view too.

## In the app

| What | Where |
|------|-------|
| New note | «Neue Notiz» in «Transkriptionen», in the header of a dossier page and in the sidebar |
| Lists | «Transkriptionen» and the dossier timeline, by date. On the same day: sessions, notes, PDF documents (`shared/utils/mergeNotes.ts`) |
| Edit | Route `note` (`views/NotePage.tsx`): autosave, «Text kopieren», assignment, «Notiz löschen», Esc goes back |
| Recently opened | Pseudonymized view: «Notiz vom TT.MM.JJJJ»; Klartext view: the first line |
| Search | Hits in ⌘K and in the dossier search, see [search.md](search.md) «Notes» |

A note that was never written disappears when the page is left (`note:discardIfEmpty`); leftovers are removed at startup.

**Autosave and conflicts** (`stores/noteDrafts.ts`): 500 ms after the last input, on leaving and on flush. `rev` counts text changes. A change by an AI application is taken over if nothing is unsaved; otherwise the user chooses between «Meine Fassung behalten» and «Geänderte Fassung übernehmen». A flush (quit, or before an AI application accesses data) saves the user's visible text.

## Deleting

- **A note:** final. Its search sections and vectors go with it.
- **A session or PDF document:** its notes stay, and the delete dialog says so. The entry's names are no longer known for redaction afterwards.
- **A patient dossier:** notes assigned only to it are deleted like entries assigned only to it; the dialog counts them, and they are part of the preview fingerprint. Other notes stay.
- **An AI connection:** its notes stay.

The dossier export (Markdown file) contains no notes.

## AI applications

`notiz_ablegen`, `notizen_lesen` and `notiz_aendern`: a connected application can store, read **and change** notes, including notes the user wrote. Rights, redaction and residual risks: [security.md](../architecture/security.md) «Notes».

## Code map

`db/migrations/027-*.sql` → `NoteRepository` → `NoteService` → `note-handlers.ts` (IPC, [ipc-api.md](../architecture/ipc-api.md)). AI: `ai/noteRedaction.ts`, `AiReadService.notes`, `AiWriteService.addNote`/`changeNote`. Search: `search/noteIndex.ts`, `noteSearch.ts`, `NoteVectorStore.ts`. UI: `components/note/`, `stores/noteDrafts.ts`.
