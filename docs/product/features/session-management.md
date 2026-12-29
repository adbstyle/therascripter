# Session Management

## Session Types

Every session has a `type` field that is either `audio` or `pdf`. The type is set at creation and never changes.

- **Audio sessions** are created when the user starts a recording. Displayed with a microphone icon.
- **PDF sessions** are created when the user imports a PDF file (drag-and-drop onto «Einträge», its «+» menu or the sidebar icon). Displayed with a document icon.

## Status Flow

Sessions move through a linear pipeline of statuses. The exact path depends on the session type.

### Audio Pipeline

```
recording -> transcribing -> diarizing -> anonymizing -> review
```

### PDF Pipeline

```
extracting -> anonymizing -> review
```

### Error and Recovery

Any processing status can transition to `error`. From the `error` state, a session can be retried by transitioning back into any processing status.

```
Valid transitions (SessionService.VALID_TRANSITIONS):

  recording    -> transcribing | error
  transcribing -> diarizing    | error
  diarizing    -> anonymizing  | error
  extracting   -> anonymizing  | error
  anonymizing  -> review       | error
  review       -> review       | error
  error        -> recording | transcribing | diarizing | extracting | anonymizing
```

The `review -> review` self-transition supports re-anonymization (e.g., after adding a blocklist entry).

### Status Labels in the UI

| Status         | German Label         | Color       |
|----------------|----------------------|-------------|
| `recording`    | Aufnahme lauft       | Recording   |
| `transcribing` | Transkription        | Primary     |
| `diarizing`    | Sprechererkennung    | Primary     |
| `extracting`   | Textextraktion       | Primary     |
| `anonymizing`  | Anonymisierung       | Primary     |
| `review`       | Review               | Success     |
| `error`        | Fehler               | Error       |

During processing, the label is replaced with the current task name and percentage (e.g., "Transkription 42%").

## Overviews

«Einträge» (`views/SessionsPage.tsx`, the start page), «Patientendossiers» (`views/DossiersPage.tsx`) and «Fachliteratur» (`views/LiteraturePage.tsx`) are built from the same parts (`components/overview/`):

| Part | Rules |
|---|---|
| `OverviewPage` | Has its own scroll area (`NestedPageScroll`) instead of a `PageBar`. The title row with the total scrolls away, the bar below it sticks. With the app sidebar collapsed, title row and bar keep room for the window buttons. Optional drop target for the whole page. Dialogs of a page stay outside it |
| `OverviewBar` | Tabs on the left; search field, filter button and «+» (`AddButton`: one action directly, several as a menu) on the right. While loading, after a load error and without any content only «+» remains. Esc in the search field clears it |
| `FilterMenu` | «Filtern und sortieren» (without filters «Sortieren»): one submenu per filter and one for the order. Stays open while choosing; several values of one filter widen it, different filters narrow. Shows the number of active filters |
| `OverviewRow` | Icon, title (the whole row opens), line of facts and state, time, «…» menu. No `contain` and no `z-index`: either would clip the menus and pickers of the row |
| `OverviewStates` | Count «N von M …» while narrowed, «Nichts gefunden» with «Suche und Filter zurücksetzen», empty, loading and error states, and below the list, while a term is entered, a button that searches it in the texts |

- **Memory only** (`stores/overviews.ts`): term, tab, filters and order last until the app quits; nothing is written to disk or a log. Deleted patient dossiers leave the filters.
- **Reveal** (`requestReveal`, `hooks/useOverviewReveal.ts`): something just created or shown from outside (finished recording, PDF import, new note, new dossier, added work, unfinished entry in «Zuletzt geöffnet») is never hidden: if the narrowing would hide it, the narrowing is cleared. An import of several PDFs or works counts all of them; the jump goes to the newest. Objects deleted meanwhile leave the request.
- **Running recording:** always visible at once as the live card above the list of «Einträge», whatever is filtered.
- **Pseudonymisation:** «Einträge» searches and sorts only by the title of the chosen view; it also searches the names of the assigned dossiers, which are shown in both views.

## Einträge

Recordings, PDF documents and notes in one list, one row each (`components/entry/EntryRows.tsx`).

- **Tabs:** Alle, Aufnahmen, Dokumente, Notizen. **Filters:** Patientendossier (incl. «Ohne Dossier»), Zeitraum (Heute, Letzte 7 Tage, Letzte 30 Tage), Stand (Fertig, Wartet, In Verarbeitung, Fehler). **Order:** Neuste zuerst, Älteste zuerst, Titel. **Search:** every word in the title or a dossier name.
- **Time groups** for both date orders: «Heute», «Gestern», «Diese Woche» (week starts on Monday), «Letzte Woche», «Älter»; empty groups are omitted.
- **«+»:** «Aufnahme starten» (absent while recording), «PDF importieren», «Neue Notiz». PDFs can be dropped onto the page.
- Without any entry: «Noch keine Einträge» with the same three actions.

## Auto-Title

Sessions receive an automatic title at creation time with the format:

```
Sitzung DD.MM.YYYY HH:MM
```

For example: `Sitzung 08.03.2026 14:30`. This is generated in `recording-handlers.ts` using the local date/time at the moment the recording starts (audio) or the import is triggered (PDF).

## Rows and cards

A row of «Einträge» shows: type icon, title, the assigned dossiers, for PDFs «Dokumentdatum TT.MM.JJJJ» («(Importdatum)» if not set), words and pseudonymisations, «N Werke», and the time («21:57», «Gestern, 14:00», «06.11., 14:00»). It shows no summary. Entries that are not finished show their status instead of the counts, with the error message and «Erneut versuchen», and a progress bar while processing; only finished entries open. The «…» menu offers «Dossier zuordnen», for PDFs «Dokumentdatum ändern», and «Löschen» (not on a running recording).

The timeline of a patient dossier shows cards (`components/entry/EntryCard.tsx`, filled by `SessionCard.tsx` and `note/NoteCard.tsx`): icon, title and time, summary or first lines of a note (at most two lines), status (`SessionStatusBlock`), and a footer with the other dossiers and the document date of a PDF. Search results and the running recording (`RecordingSessionCard`, «REC» instead of the time) reuse the card's header.

**Patient dossiers (#205).** Every entry can be assigned and unassigned whatever its state: from the row menu in «Einträge», from the badges on the live recording card and the timeline cards, and in the editor header (`AssignDossiersPopover`). The document date changes neither the order nor the time groups of «Einträge» (#205 OOS 4). `session:list` returns the dossiers with every session (`SessionListItem`); the list reloads on `sessions:changed` and `dossiers:changed`. Details: [patient-dossiers.md](patient-dossiers.md).

## Rename

The title is edited in place in the header of the opened entry (`components/review/EditableSessionTitle.tsx`); «Einträge» offers no rename.

## Delete

Sessions are kept until the user deletes them — there is no automatic deletion by age (#202). **Deliberate extension of #202 OOS 3** («nicht mehrere Sitzungen in einem Schritt löschen»): deleting a patient dossier (#207) deletes all sessions and PDF documents assigned only to it in one step, after a confirmation that names their number ([patient-dossiers.md](patient-dossiers.md#deleting)). The session list itself still deletes one session at a time. Deleting a session (row menu in «Einträge», card in a dossier timeline, trash button in the Review Editor) shows `DeleteSessionDialog.tsx`, the one delete dialog for both places, built on `ConfirmDialog.tsx`:

- Title: «Eintrag löschen»
- Message: the session title in guillemets, asking for confirmation
- «Gelöscht werden:» — a list of exactly what exists for this session (`sessionDeletionDetails` in `src/shared/utils/`):
  - «Audioaufnahme» / «Original-PDF» — only while the source file still exists (at the earliest 24 h after successful processing, at the latest until the next cleanup run — see below; for failed sessions until deleted)
  - «Transkript inklusive Ihrer Bearbeitungen» / «Text des PDF-Dokuments inklusive Ihrer Bearbeitungen» and «Pseudonymisierung samt den Originaltexten aller Platzhalter» — once processing finished
  - «Zwischenergebnisse der Verarbeitung» — raw transcript, speaker assignment, extracted text, if present
  - «Für die Suche aufbereitete Texte» — once processing finished once (`reviewAt` set; it is never reset): from then on the search index holds title, summary and text in clear text (Epic #192, #207)
  - «Titel» or «Titel und Zusammenfassung»
  - Blocklist entries and backups of the Mac are not mentioned: deleting a session does not touch them
- «Verschwindet aus den Patientendossiers:» (with exactly one: «Verschwindet aus dem Patientendossier:») — the dossiers the session is assigned to, with ID and birth date where present (#205 AK 23); omitted without assignment. In the list the dialog reads the current list item (it reloads on every change), in the Review Editor the state when the trash button was clicked
- Warning: «Diese Aktion kann nicht rückgängig gemacht werden.»
- Focus defaults to «Abbrechen» to prevent accidental deletion

The Review Editor fetches the current session when the trash button is clicked, so the list reflects a summary that arrived or a recording that was removed after the editor opened.

When confirmed, `SessionService.deleteSession()` marks the session (`deleting_at`) — which also removes it from «Zuletzt geöffnet» at once (#213 PC 2) —, aborts its tasks, removes all its files and the row, and checkpoints the WAL. An interrupted or incomplete deletion is finished at the next start. Details, including why nothing is recoverable from the app's files: [storage.md — Deleting a session](../architecture/storage.md#deleting-a-session).

## Source-File Cleanup

`SourceFileCleanupService` deletes the source file (audio WAV or imported PDF) of sessions that have been in `review` status for more than 24 hours and sets its path to `null`. Text, pseudonymization, title and summary stay. Failed sessions keep their source file until the user deletes them, so a retry works at any age.

- **Interval:** runs immediately at app startup, then every 6 hours (`CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000`)
- **Effective time:** a source file goes at the earliest 24 h after `review_at` and at the latest at the next run after that (24 to ~30 h while the app runs); runs only happen while the app runs, so a quit app deletes it at its next start. Public texts word it as «frühestens 24 Stunden nach erfolgreicher Verarbeitung, sobald die App das nächste Mal aufräumt» (storage.md «Source-file cleanup»)
- **Spotlight exclusion:** at startup `ensureSpotlightExclusion()` (`StartupCleanupService`) makes sure a `.metadata_never_index` marker file exists in the data directory to keep Spotlight from indexing session data.

## Orphaned Session Recovery

At app startup (`src/main/index.ts`), the `TaskQueueService.recoverOrphanedSessions()` method detects and recovers orphaned sessions.

An orphaned session is one that:
- Has a processing status (`extracting`, `transcribing`, `diarizing`, or `anonymizing`)
- Has no pending or running tasks in the task queue

This can happen if the app crashes or is force-quit during processing. Such sessions are marked with `error` status and the message "Verarbeitung wurde unerwartet abgebrochen." so the user can see what happened.

Additionally, `recoverStuckTasks()` resets any tasks that were `running` when the app shut down back to `pending` status, allowing them to be retried.

## Data Model

The `Session` interface (`src/shared/types/Session.ts`):

| Field             | Type                | Description                              |
|-------------------|---------------------|------------------------------------------|
| `id`              | `string`            | UUID                                     |
| `title`           | `string`            | User-visible name                        |
| `type`            | `'audio' \| 'pdf'`  | Session type, set at creation            |
| `status`          | `SessionStatus`     | Current pipeline stage                   |
| `audioPath`       | `string \| null`    | Path to WAV file                         |
| `transcriptPath`  | `string \| null`    | Path to transcript JSON                  |
| `anonymizedPath`  | `string \| null`    | Path to anonymized TipTap document       |
| `diarizationPath` | `string \| null`    | Path to diarization JSON                 |
| `pdfPath`         | `string \| null`    | Path to imported PDF file                |
| `entityMap`       | `EntityMap \| null` | Placeholder-to-original mapping          |
| `errorMessage`    | `string \| null`    | Error details when status is `error`     |
| `createdAt`       | `string`            | ISO timestamp of creation                |
| `updatedAt`       | `string`            | ISO timestamp of last update             |
| `reviewAt`        | `string \| null`    | ISO timestamp of first review transition |

The `reviewAt` field is set automatically on the first transition to `review` status and is never reset on subsequent re-anonymizations. It is used to determine when source files can be cleaned up (24 hours after first review).
