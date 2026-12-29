# Fachliteratur

Professional articles and books the user stores in a library of their own (Epic #193). A «work» is one stored file, a «part» one PDF page or one EPUB section. The text of a work is stored as published, without pseudonymisation. PDF and EPUB files can be added.

## Adding works

On the page «Fachliteratur»: «+» «Werk hinzufügen» (also in the sidebar) or dropping files onto the page. Each file is handled on its own, a rejected file does not stop the others and is listed with its reason. The format is detected from the content, not the extension. Rejected are, among others, password-protected, damaged, empty and copy-protected files, files over 500 MB and e-books that are a folder rather than a file. Duplicates are allowed.

The app copies the file to `~/.therascript/literature/<work-id>/` under its own name, read-only; the file the user chose stays untouched. Title, author and year come from the metadata of the file; without a title the file name is used.

## Overview

The page «Fachliteratur» is an overview ([session-management.md](session-management.md#overviews)). Tabs «Alle» / «Verknüpft» (with a patient dossier or an entry) / «Nicht verknüpft»; filters Patientendossier (incl. «Ohne Dossier», from `dossierIds` of the list items, view `literature_in_dossiers`) and Stand (Fertig, Wartet, In Verarbeitung, Eingeschränkt lesbar, Nicht lesbar, Fehler); order Neuste zuerst, Titel, Autor:in (works without author last); search in title and author. A row shows «Autor, Jahr», format, «in N Dossiers» / «in N Einträgen» / «Nicht verknüpft», the state while not ready or not fully readable, and the day it was added; its menu offers «Verknüpfen» and «Entfernen». With a term entered, a button below the list opens the library search with it (route `literatureSearch`; the term is passed in memory only).

## Processing

The text is built part by part in a lane of its own (`LiteratureProcessor`), beside the task queue. It gives way to recordings and to every processing of sessions, never counts as work for updates, and continues after a restart where it stopped. The row on the overview and the page of the work show the state and the progress; what failed can be retried. A work that is only partly readable says so. The original can always be opened.

## Text recognition

Pages of a PDF without a usable text layer are recognised on the Mac with Apple Vision, German and English (`ocr/VisionPageRecognizer.ts`, `vision-ocr --layout`). A page needs recognition when its text layer has at most 50 characters, or at most 400 characters that all stand in the upper or lower tenth of the page (a scan with a stamp). The longer of both texts wins. Text steps of all works run before recognition.

- **Reading order** comes from the positions of the lines (`ocr/readingOrder.ts`): columns, double pages, headings across columns. A skewed scan is straightened first, by the angle of the line boxes (Vision reports them tilted). A full-width table or figure that is set apart by space and splits a hyphenated word moves behind the text that follows it. A table with at least two rows of three or more cells, at most one of them wide, is read row by row in one piece when the text around it shows where the columns start; a table within one column stays there. A table without such text (alone on its page or with only a caption), other tables and flow charts may come out column by column or mixed.
- **Waiting and failing:** a page that fails or takes longer than 120 s is tried twice, then counts as without text. While macOS blocks the program, recognition waits and no work fails. On Macs with at most 8 GB RAM no page starts while the search is being prepared.
- **«Texterkennung neu starten»** (PDF only, tab «Angaben» and on works that are not readable or failed) recognises all pages anew and ignores the text layer. Title, author, year and links stay; the old text stays readable and searchable until the new one is complete, and stays for good if nothing is found. It cannot be fetched back afterwards, which the dialog says.
- **Limits:** recognition errors cannot be corrected; scans lying on their side without a rotation mark give unusable text.

## EPUB

EPUB 2 and 3 are read with `readers/epub/`. A part is one document of the reading order, a paragraph one block of its mark-up.

- **Refused** is copy protection (Adobe, Apple, Readium LCP, encrypted or scrambled documents). Books with disguised embedded fonts only are readable. Every document is read once when the file is added, so damage shows then.
- **Left out** of the text: the table of contents page, printed page numbers, hidden elements, scripts, ruby readings and the alternative texts of images.
- **Parts without text:** a part with pictures only makes the work partly readable, except before the first part with text (cover, title page).
- **Table of contents:** from the navigation document, otherwise from the NCX, shown in the first tab «Inhalt» of the side panel (`WorkTocPanel`). A click scrolls to the place without a history entry. A book without either has no tab; none is guessed from headings. For PDFs see [Bookmarks of a PDF](#bookmarks-of-a-pdf).
- **Limits** (`limits.ts`): 50,000 archive entries, 16 MiB per document, 128 MiB for all documents of the reading order, 5,000 documents, 20 million characters of extracted text and 200,000 paragraphs per book (checked at import, which parses every document), 1,000 nested elements. A table of contents has at most 5,000 entries and nine levels, as for PDFs (`readers/toc.ts`).
- **Original:** the app «Bücher» makes its own copy when it opens the file, depending on its settings also in iCloud. Therascript cannot remove that copy, which the tab «Angaben» and the remove dialog say.

## Bookmarks of a PDF

The bookmarks of a PDF become its table of contents (`readers/pdfOutline.ts`, #303), shown in the same tab «Inhalt». Each entry knows its page only, so a click scrolls to the start of the page, or to the notice of the gap if the page has no text.

- An entry without title or without a target inside the file is left out, its children stay. A heading without target takes the one of its first child that has one. In PDFs and EPUBs alike, what stood below a left-out entry moves up one level per left-out ancestor (`promotedLevels`).
- Bookmarks that all point at the same place count as none. Nothing is guessed from headings.
- **Works added before** (migration 033) are filled in one at a time, only when there is nothing to build and neither a recording nor a session is being processed. Text, search index and state of the work stay as they are; the tab appears on the open page without moving it. A file that is missing or unreadable is given up silently, as is one that took the app down twice.
- **Bookmarks that hang the app** (a cyclic page tree keeps pdfjs busy for good): a build reads them on its first attempt to open the file only. From the second on it skips them and leaves one later attempt after publishing, so the text is never lost to them.
- **Limits:** pdfjs reads the whole outline in one synchronous piece (about 50–80 ms for 5,000 bookmarks). It never answers for bookmarks nested some thousand levels deep; after 30 s the work counts as having none.

## Reading and editing

The page of a work shows its text, lets the user copy the whole text and open the original in the default program. Title, author and year can be edited; unsaved input is saved on quit.

## Linking

A work can be linked to patient dossiers, sessions and PDF documents, in every processing state. A dossier holds the works linked to it directly and those linked to one of its entries (view `literature_in_dossiers`). A link changes neither text nor exports. Removing a link, an entry or a dossier keeps the work.

In the UI (`components/literature/`):

- **Timeline cards** of sessions and PDF documents show linked works as chips (two, then «+n», which expands in place so that entries that cannot be opened yet still show every work); «Einträge» shows their number.
- **Side panel** (#290): the tab «Literatur» of a session or PDF document (`EntryLiterature`) and of a dossier (`components/dossier/DossierLiterature.tsx`, one list with the origin «Über …» for works linked through entries; only direct links can be unlinked there). The work page has the tab «Verknüpfungen» (`WorkLinksPanel`) and, in its header, chips and «Verknüpfen».
- **Pickers** (`LinkLiteraturePopover`, `WorkLinksPopover` on `components/common/CheckboxPopover.tsx`) offer every processing state. Entry titles follow the chosen view and the filter searches only what is shown. While an AI application is connected, both say that it also receives a linked work.
- The delete dialogs of sessions, PDF documents and dossiers name «Verknüpfte Fachliteratur» under what stays.

## AI applications

A connected AI application that may read a patient dossier can list, read and search the works of that dossier: those linked to it or to one of its entries, also under rights granted before. Text, title, author, year and table of contents go out unchanged.

**Targeted reading (#302).** Large works need not be read in full (`main/ai/workChapters.ts`, `workWindow.ts`):

- `literatur_inhaltsverzeichnis` numbers the entries of the table of contents and gives the size of each, subchapters included. In an EPUB a chapter ends where the next entry of the same or a higher level starts. In a PDF, where an entry knows its page only, it ends with the page on which that next entry starts, so no text of its own is missing. Either way the first and last lines can hold text of its neighbours. EPUB files and PDFs with bookmarks have a table of contents; nothing is derived from the text of other works.
- `literatur_lesen` with `kapitel` reads one chapter. With `stelle` it reads at most 1,000 words around a place, 400 before and 600 after; `richtung` `davor` or `danach` continues without gap or overlap. The answer names the chapters at the start of the text, then «Ab Stelle N» for each chapter that begins inside it (at most 10), and the requested place if the text neither starts nor ends there. A search hit names its place and its chapters (more than one if the section found reaches over a chapter border).
- **Outside the chapters:** a place or hit in no chapter of a work with a table of contents is called «ausserhalb der Kapitel»; the first page of the table of contents gives the size of the text before the first chapter and how to read it.
- **Missing text:** a chapter, place or part of the whole work says how many pages or sections in it have no recognised text, and the table of contents marks such chapters «unvollständig». The text itself and its places stay as they are.
- While the bookmarks of a PDF added before are still to be read, the answers say so instead of «hat kein Inhaltsverzeichnis».
- A work of more than 20,000 words read without a selection gives only its size and these ways; `ganzes_werk` asks for the whole text.
- Chapter numbers and places belong to one version of the text, so both require `stand`.

What goes out and what is logged: [ai-connections.md](ai-connections.md) and [security.md](../architecture/security.md#linked-literature-284).

## Keeping and removing

A work is kept until the user removes it or removes Therascript completely. The 24-hour period for original PDFs does not apply. «Werk entfernen» deletes the copy of the file, the text, title, author and year and the links of the work, also while it is being processed; the file the user added it from stays. Deleting a patient dossier, session or PDF document keeps linked works. «TheraScript vollständig entfernen» deletes the whole library.

The public statements on this (Settings → Daten & Datenschutz, README, website, Datenschutzerklärung) are checked by `src/shared/__tests__/privacy-statements.test.ts`.

Storage and deletion details: [storage.md](../architecture/storage.md#fachliteratur). Channels: [ipc-api.md](../architecture/ipc-api.md#literature-handlers-278).
